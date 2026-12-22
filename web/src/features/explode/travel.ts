// How the parts of an exploded view travel: apart and together as Preferences say view changes move, or
// after the slider. The bar (index.ts), the print check and the agents all move them through here.

import { exploded, setExploded } from "../../app/explode.ts";
import { prefs } from "../../app/prefs.ts";
import { store } from "../../app/state.ts";

/** a model that takes longer than this to draw again (ms) goes straight there, and follows the slider when it rests */
const SLOW_MS = 60;
/** how long the parts take to move apart, ms */
const TRAVEL_MS = 450;

/** how long the last change took to draw, ms */
let took = 0;
/** the parts are on their way: a newer change stops them */
let travel = 0;
let timer = 0;

/** Moves the parts to `to` now, timing it. */
function put(to: number): void {
  const t0 = performance.now();
  setExploded(to);
  took = performance.now() - t0;
}

/** Moves the parts apart or together, travelling there as Preferences say view changes do. Resolves once they are there. */
export function explodeTo(to: number): Promise<void> {
  const run = ++travel;
  window.clearTimeout(timer);
  const from = exploded();
  if (!prefs().animateViews || took > SLOW_MS || from === to) {
    put(to);
    return Promise.resolve();
  }
  const start = performance.now();
  return new Promise((done) => {
    const step = (): void => {
      if (run !== travel) return done();
      const t = Math.min(1, (performance.now() - start) / TRAVEL_MS);
      put(t < 1 && took <= SLOW_MS ? from + (to - from) * (1 - (1 - t) ** 3) : to);
      if (exploded() === to || !store.session) done();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/** Puts the parts back at once. */
export function putBack(): void {
  travel++;
  window.clearTimeout(timer);
  took = 0;
  setExploded(0);
}

/** Follows the slider: at once for a light model, when it rests for a heavy one. */
export function slide(to: number): void {
  travel++;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => put(to), took > SLOW_MS ? 150 : 0);
}
