// Checks the 3D view's own light: two walls that meet are never lit alike, whichever way they are
// seen, and nothing is lit past white.
//   npx tsx src/app/viewLight.check.ts
import { faceLight, viewLight, type Dir } from "./viewLight.ts";

let failed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
}

const DEG = Math.PI / 180;
const wall = (deg: number): Dir => [Math.cos(deg * DEG), Math.sin(deg * DEG), 0];
const eye = (az: number, alt: number): Dir => [Math.cos(az * DEG) * Math.cos(alt * DEG), Math.sin(az * DEG) * Math.cos(alt * DEG), Math.sin(alt * DEG)];
const dot = (a: Dir, b: Dir): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** a level as the screen shows it, 0 to 255 */
const tone = (v: number): number => 255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

const usual = viewLight({ sun: "view", ambient: 1 });

/** the least two adjoining walls of a building turned `turn` degrees differ on screen, over every way both are seen */
function leastApart(turn: number): number {
  let least = Infinity;
  for (let k = 0; k < 4; k++) {
    const a = wall(turn + 90 * k);
    const b = wall(turn + 90 * (k + 1));
    for (let az = 0; az < 360; az += 3) {
      for (let alt = -60; alt <= 75; alt += 15) {
        const v = eye(az, alt);
        if (dot(a, v) <= 0 || dot(b, v) <= 0) continue;
        least = Math.min(least, Math.abs(tone(faceLight(usual, a, v)) - tone(faceLight(usual, b, v))));
      }
    }
  }
  return least;
}

check(leastApart(0) >= 10, `the walls of a square building always differ: at least ${leastApart(0).toFixed(1)} of 255`);
const corner = Math.abs(tone(faceLight(usual, wall(0), eye(45, 0))) - tone(faceLight(usual, wall(90), eye(45, 0))));
check(corner >= 20, `a corner seen square on: ${corner.toFixed(1)} of 255 apart`);

const grey = 0.18;
const onGrey = Math.abs(tone(grey * faceLight(usual, wall(-90), eye(-45, 35))) - tone(grey * faceLight(usual, wall(0), eye(-45, 35))));
check(onGrey >= 9, `the front and side of a mid-grey building: ${onGrey.toFixed(1)} of 255 apart`);

let most = 0;
let least = Infinity;
for (let az = 0; az < 360; az += 5) {
  for (let alt = -90; alt <= 90; alt += 5) {
    const n = eye(az, alt);
    for (let va = 0; va < 360; va += 15) {
      for (let vt = -90; vt <= 90; vt += 15) {
        const v = eye(va, vt);
        if (dot(n, v) <= 0) continue;
        const level = faceLight(usual, n, v);
        most = Math.max(most, level);
        least = Math.min(least, level);
      }
    }
  }
}
check(most <= 1.1, `the brightest face (a slope turned to the side light) is about its own colour: ${most.toFixed(3)}`);
check(least >= 0.37, `the darkest face still shows: ${least.toFixed(3)}`);

const iso = eye(-45, 35);
const up = faceLight(usual, [0, 0, 1], iso);
const front = faceLight(usual, wall(-90), iso);
const right = faceLight(usual, wall(0), iso);
check(up > front && front > right, `from the usual view the top is lightest, then the front, then the side: ${[up, front, right].map((v) => v.toFixed(2)).join(" ")}`);
const down = faceLight(usual, [0, 0, -1], eye(-45, -35));
check(up - down > 0.3, `a ceiling is darker than a floor: ${down.toFixed(2)} against ${up.toFixed(2)}`);

const dark = viewLight({ sun: "view", ambient: 0 });
check(faceLight(dark, wall(0), wall(0)) >= 0.7, "with the ambient light off, the lamp at the eye lights the model");
const sunny = viewLight({ sun: "heliodon", ambient: 1 });
const sun = eye(-120, 50);
check(faceLight(sunny, [0, 0, 1], sun) <= 1.05, "a Heliodon's sun doesn't burn the ground out");
check(faceLight(sunny, [0, 0, 1], sun) - faceLight({ ...sunny, sun: 0 }, [0, 0, 1], sun) > 0.35, "and its shadows show");
check(viewLight({ sun: "off", ambient: 0 }).sun === 0 && viewLight({ sun: "off", ambient: 0 }).up === 0, "no sun and no ambient light is dark");

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
