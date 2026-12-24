// Loading overlay: a centred label and an indeterminate bar over the drawing
// while a file is read. Parsing is synchronous, so the caller yields a frame
// before it starts the overlay, and calls the returned function when parsing is
// done or has failed. Given onCancel, the card has an X that calls it. Work that
// knows how far along it is (an upload) changes the label and fills the bar, and the card
// says how long is left, from the work's own pace or as the caller reckons it; a line under
// the bar can say what is being counted. One long step that freezes the page (placing a
// big model) can't move the bar from script, so expect() hands the bar and a countdown to
// the browser's compositor, which draws them while the page is busy. The start hub
// steps aside while any overlay shows (onLoading), so a file opened from it shows its progress.

import "./loading.css";
import { byId, h } from "./dom.ts";
import { noteWorking } from "./pageStopped.ts";

const CROSS = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 3.5 8.5 8.5M8.5 3.5 3.5 8.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;

/** how many overlays are showing, and who wants to know when that goes from none to some or back */
let showing = 0;
const loadingListeners: (() => void)[] = [];

/** Whether a loading overlay is showing. */
export function isLoading(): boolean {
  return showing > 0;
}

/** Calls `fn` whenever a first overlay shows or the last one goes. */
export function onLoading(fn: () => void): void {
  loadingListeners.push(fn);
}

function count(by: 1 | -1): void {
  showing += by;
  if (showing === (by === 1 ? 1 : 0)) for (const fn of loadingListeners) fn();
}

/** The function that removes the overlay, which can also change what it says and how full its bar is. */
export interface Loading {
  (): void;
  label(text: string): void;
  /**
   * Fills the bar to `fraction` (0 to 1); null makes it the moving bar again. `leftMs` is how long
   * is left as the caller reckons it (null: not said); left out, the bar's pace so far says it.
   */
  progress(fraction: number | null, leftMs?: number | null): void;
  /** the line under the bar: what is being counted ("48,200 of 141,854 objects"); "" clears it */
  detail(text: string): void;
  /**
   * One step that freezes the page for about `ms`: the bar runs from where it is to `to` (the end
   * by default) and the time left counts down from `ms` plus `after` (what the steps after it take),
   * both drawn by the compositor, so they move while the page is busy. Past `ms` the bar creeps and
   * the count stops at what is after (else "Almost done"); `after` null shows no time left (what
   * comes after isn't known yet). The next progress() takes over.
   */
  expect(ms: number, to?: number, after?: number | null): void;
  /** how full the bar is (0 to 1), counting how far a step expect() runs has got */
  at(): number;
}

/** how long a step expect() runs may overrun its reckoning before the bar reaches `to` */
const OVERRUN = 3;
/** the share of an expected step the bar covers in the reckoned time; it creeps through the rest */
const ON_TIME = 0.9;
/** the height of the countdown's line, as loading.css sets it (.loading-left, .loading-roll > div) */
const LINE = 16;
/** a pace needs this long and this much of the bar before it says how long is left */
const PACE_MS = 1000;
const PACE_SHARE = 0.02;

/** "12 s left", "3 min left", "Almost done" */
function leftText(ms: number): string {
  const s = Math.ceil(ms / 1000);
  if (s <= 1) return "Almost done";
  if (s < 90) return `${s} s left`;
  return `${Math.round(s / 60)} min left`;
}

/**
 * The countdown of an expected step: each text and when (ms from the start) it shows, from
 * `ms` + `after` left down to `after`, a text a second (a minute's text stays a minute).
 */
function countdown(ms: number, after: number): { text: string; at: number }[] {
  const out: { text: string; at: number }[] = [];
  const say = (text: string, at: number): void => {
    if (out.at(-1)?.text !== text) out.push({ text, at });
  };
  for (let t = 0; t < ms; t += 1000) say(leftText(ms + after - t), t);
  say(leftText(after), ms);
  return out;
}

const reduced = (): boolean => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const slide = (f: number): string => `translateX(${((Math.min(1, Math.max(0, f)) - 1) * 100).toFixed(2)}%)`;

/** Shows the overlay over the canvas area and returns the function that removes it. */
export function showLoading(label: string, onCancel?: () => void): Loading {
  const text = h("div", { cls: "loading-label", text: label, title: label });
  const fill = h("div", { cls: "loading-bar-fill" });
  const head = h("div", { cls: "loading-head" }, text);
  if (onCancel) {
    const cancel = h("button", { cls: "icon-btn loading-cancel", html: CROSS, title: "Cancel", attrs: { type: "button", "aria-label": "Cancel" } });
    cancel.addEventListener("click", onCancel);
    head.append(cancel);
  }
  const detail = h("span", { cls: "loading-detail" });
  // the time left is one line, or a column of them the countdown slides through
  const left = h("span", { cls: "loading-left" });
  // the counts change many times a second: kept out of what the status announces, which is the label
  const foot = h("div", { cls: "loading-foot", hidden: true, attrs: { "aria-hidden": "true" } }, detail, left);
  const overlay = h(
    "div",
    { cls: "loading", attrs: { role: "status", "aria-live": "polite" } },
    h("div", { cls: "loading-card" }, head, h("div", { cls: "loading-bar" }, fill), foot),
  );
  byId("canvas-wrap").append(overlay);
  let shown = true;
  count(1);
  // the job a page ended by the system was doing (desktop app): its first label names it best
  noteWorking(label);

  // where the bar is when no step runs, and where the pace was first taken from
  let fraction: number | null = null;
  let pace: { t: number; f: number } | null = null;
  // the step expect() runs: its animations, and enough to say how far the bar has got
  let run: { from: number; to: number; ms: number; start: number; anims: Animation[] } | null = null;

  const showFoot = (): void => {
    foot.hidden = !detail.textContent && !left.textContent;
  };
  const say = (ms: number | null): void => {
    left.replaceChildren(ms === null ? "" : h("div", { text: leftText(ms) }));
    showFoot();
  };
  const runAt = (r: NonNullable<typeof run>): number => {
    const t = (performance.now() - r.start) / r.ms;
    const share = t <= 1 ? ON_TIME * t : ON_TIME + (1 - ON_TIME) * Math.min(1, (t - 1) / (OVERRUN - 1));
    return r.from + (r.to - r.from) * share;
  };
  const at = (): number => (run ? runAt(run) : (fraction ?? 0));
  /** ends a running step, the bar left where the step had got it, without sliding back first */
  const stopRun = (): void => {
    if (!run) return;
    const got = runAt(run);
    fill.style.transition = "none";
    fill.style.transform = slide(got);
    for (const a of run.anims) a.cancel();
    run = null;
    fraction = got;
    void fill.offsetWidth;
    fill.style.transition = "";
  };

  const done = (): void => {
    if (!shown) return;
    shown = false;
    for (const a of run?.anims ?? []) a.cancel();
    run = null;
    overlay.remove();
    count(-1);
    noteWorking(label, true);
  };
  return Object.assign(done, {
    label(next: string): void {
      text.textContent = next;
      text.title = next;
    },
    progress(f: number | null, leftMs?: number | null): void {
      const ran = run !== null;
      stopRun();
      fill.classList.toggle("known", f !== null);
      if (f === null) {
        fraction = null;
        pace = null;
        fill.style.transform = "";
        say(null);
        return;
      }
      // the bar never goes back: a step that ran ahead of the work holds it until the work catches up
      const g = ran ? Math.max(f, fraction ?? 0) : Math.min(1, Math.max(0, f));
      fraction = g;
      fill.style.transform = slide(g);
      if (leftMs !== undefined) {
        say(leftMs);
        return;
      }
      const now = performance.now();
      if (!pace || g < pace.f) pace = { t: now, f: g };
      const dt = now - pace.t;
      const df = g - pace.f;
      if (dt >= PACE_MS && df >= PACE_SHARE) say(((1 - g) * dt) / df);
    },
    detail(next: string): void {
      detail.textContent = next;
      detail.title = next;
      showFoot();
    },
    expect(reckoned: number, to = 1, after: number | null = 0): void {
      stopRun();
      const ms = Math.max(1, reckoned);
      const from = fraction ?? 0;
      fill.classList.add("known");
      fill.style.transform = slide(from);
      const anims: Animation[] = [];
      if (!reduced() && typeof fill.animate === "function") {
        anims.push(
          fill.animate(
            [
              { transform: slide(from), offset: 0 },
              { transform: slide(from + (to - from) * ON_TIME), offset: 1 / OVERRUN },
              { transform: slide(to), offset: 1 },
            ],
            { duration: ms * OVERRUN, fill: "forwards" },
          ),
        );
      }
      run = { from, to, ms, start: performance.now(), anims };
      pace = null;
      if (after === null) {
        say(null);
        return;
      }
      // the countdown: a column of texts, one line showing, stepped up as each one's time comes
      const steps = countdown(ms, after);
      const roll = h("div", { cls: "loading-roll" }, ...steps.map((s) => h("div", { text: s.text })));
      left.replaceChildren(roll);
      showFoot();
      const end = steps.at(-1)!.at;
      if (steps.length > 1 && end > 0 && typeof roll.animate === "function") {
        anims.push(
          roll.animate(
            steps.map((s, i) => ({ transform: `translateY(${-i * LINE}px)`, offset: s.at / end, easing: "step-end" })),
            { duration: end, fill: "forwards" },
          ),
        );
      }
    },
    at,
  });
}

/** how long work runs before slowLoading's overlay shows */
const SLOW_MS = 400;

/**
 * The overlay for work that is often quick (saving a drawing): it shows only once the work has
 * taken SLOW_MS, so a quick one doesn't flash it. done() removes it, or keeps it from showing.
 */
export function slowLoading(label: string, onCancel?: () => void): { progress(fraction: number): void; done(): void } {
  let shown: Loading | null = null;
  let fraction = 0;
  const timer = window.setTimeout(() => {
    shown = showLoading(label, onCancel);
    shown.progress(fraction);
  }, SLOW_MS);
  return {
    progress(f) {
      fraction = f;
      shown?.progress(f);
    },
    done() {
      window.clearTimeout(timer);
      shown?.();
    },
  };
}

/**
 * The overlay for one step that is quick for most drawings but freezes the page for a big one
 * (building the 3D model). No timer can show it while the page is busy, so it is there from the start
 * and the compositor brings it into view after a moment: a quick step never shows it.
 */
export function freezing(label: string): () => void {
  const done = showLoading(label);
  byId("canvas-wrap").lastElementChild?.classList.add("late");
  return done;
}
