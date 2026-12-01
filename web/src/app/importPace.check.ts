// Checks importPace.ts under Node: the reckoning against the placings it was measured on, and what it
// learns and keeps. Run from web/:
//   npx tsx src/app/importPace.check.ts

import { learnedSpeed, learnSpeed, placeMs, readSpeed } from "./importPace.ts";

let failed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
}

// the placings measured on an M3 Max (faces, objects, ms), each within 40% of the reckoning, most within 10%
const MEASURED: readonly [string, number, number, number, number][] = [
  ["182 MB model", 653_268, 141_854, 8937, 0.1],
  ["300 meshes of 2,000 faces", 600_000, 300, 5930, 0.1],
  ["60,000 meshes of 10 faces", 600_000, 60_000, 6823, 0.1],
  ["150,000 curves", 100, 150_001, 1142, 0.4],
];
for (const [what, faces, objects, ms, within] of MEASURED) {
  const r = placeMs(faces, objects, 1);
  check(Math.abs(r - ms) / ms <= within, `${what}: ${Math.round(r)} ms reckoned, ${ms} measured`);
}

check(readSpeed(100, 653_268, 141_854) === null, "a reading of under 300 ms says no speed");
const s = readSpeed(1568 * 3, 653_268, 141_854);
check(s !== null && s > 3 && s < 4, `a reading three times the M3's says about 3.5 (${s?.toFixed(2)})`);
check(readSpeed(1e9, 10, 10) === null, "a reading of almost nothing says no speed");

// localStorage, as the browser has it
const kept = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
};
check(learnedSpeed() === null, "nothing learned yet");
learnSpeed(500, 100_000, 0);
check(learnedSpeed() === null, "a placing under 1.5 s teaches nothing");
learnSpeed(placeMs(600_000, 300, 2), 600_000, 300);
check(Math.abs((learnedSpeed() ?? 0) - 2) < 0.01, `a placing at twice the M3's time learns 2 (${learnedSpeed()})`);
learnSpeed(placeMs(600_000, 300, 4), 600_000, 300);
check(Math.abs((learnedSpeed() ?? 0) - 3) < 0.01, `the next, at four times, blends to 3 (${learnedSpeed()})`);
learnSpeed(placeMs(600_000, 300, 1000), 600_000, 300);
check((learnedSpeed() ?? 0) <= 12, `a fluke (a paused tab) is held to 12 at most (${learnedSpeed()})`);

if (failed) {
  console.log(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
