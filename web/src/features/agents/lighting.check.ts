// Checks the lighting tool's arguments: a number outside its range is refused with the range, and nothing
// is changed; it is not moved to the nearest end of the range. Run from web/:
//   node_modules/.bin/tsx --expose-gc src/features/agents/lighting.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { lighting } from "./lighting.ts";

const s = openVwx(blankDrawing("mm"), "check.vwx");
const viewOf = (): Record<string, unknown> => (lighting(s, {}) as { view3d: Record<string, unknown> }).view3d;

let passed = 0;
const refused = (a: unknown, part: string, what: string): void => {
  try {
    lighting(s, a as never);
  } catch (e) {
    const msg = String((e as Error).message);
    if (!msg.includes(part)) throw new Error(`FAILED: ${what}: refused with "${msg}"`);
    passed++;
    return;
  }
  throw new Error(`FAILED: ${what}: it was not refused`);
};

lighting(s, { viz: { ambient: 1.5, haze: 0.25 } });
refused({ viz: { ambient: 5 } }, "viz.ambient is a number from 0 to 2, got 5", "ambient above 2 is refused");
refused({ viz: { ambient: -1 } }, "viz.ambient is a number from 0 to 2, got -1", "ambient below 0 is refused");
refused({ viz: { haze: 3, ambient: 0.5 } }, "viz.haze is a number from 0 to 1, got 3", "haze above 1 is refused");
passed++;
if (viewOf().ambient !== 1.5 || viewOf().haze !== 0.25) throw new Error("FAILED: a refused view change left the view as it was");
passed++;
console.log(`lighting: ${passed} checks passed`);
