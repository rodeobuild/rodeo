// The Moon Cycle's own geometry, moved from kinds/moonCycle.ts: the eight places round the orbit (each place's orbit point, its face,
// the line from the moon to its face and the anchor its name is set at), the orbit's arrow, and the chosen date's place on the
// orbit (its moon, the line from the Earth, and the caption's anchor). cycleFrame routes it to site.wasm (module 48, op 4801,
// ../../rust/src/moon_cycle.rs), one call a frame; cycleFrameTs is its TypeScript body, which the module answers to the bit. The
// date's phase (astro's moonPhase) comes in as its angle; the discs, the arcs, the words and the pens stay in the kind.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pt, polar } from "../draw.ts";
import { fastKept } from "../wasm.ts";

/** The orbit's radius, the ring of faces, and the sizes of the discs, as fractions of Size (kinds/moonCycle.ts's). */
const ORBIT = 0.27;
const FACES = 0.42;
const FACE = 0.05;
const MOON = 0.028;
const EARTH = 0.07;

export interface CycleInput {
  readonly size: number;
  /** the text size and the small size, mm */
  readonly text: number;
  readonly small: number;
  /** the chosen date's phase angle (degrees counter-clockwise from the new moon's place), or null when it is not marked */
  readonly dateAngle: number | null;
}

export interface CyclePlace {
  readonly angle: number;
  readonly orbit: Pt;
  readonly face: Pt;
  /** the line from the moon on the orbit out to its face */
  readonly lineFrom: Pt;
  readonly lineTo: Pt;
  /** where the place's name is set */
  readonly label: Pt;
}

export interface CycleFrame {
  readonly places: CyclePlace[];
  /** the orbit's arrow, from and to */
  readonly arrowFrom: Pt;
  readonly arrowTo: Pt;
  /** the chosen date's moon on the orbit, its line from the Earth, and the caption's anchor (null when not marked) */
  readonly date: { readonly moon: Pt; readonly lineFrom: Pt; readonly lineTo: Pt } | null;
  readonly caption: Pt;
}

/** The TypeScript body: the same values as the module's answer. */
export function cycleFrameTs(s: CycleInput): CycleFrame {
  const o = pt(0, 0);
  const size = s.size;
  const rLabel = (FACES + FACE) * size + s.text * 0.8;
  const places: CyclePlace[] = Array.from({ length: 8 }, (_, i) => {
    const angle = i * 45;
    return {
      angle,
      orbit: polar(o, ORBIT * size, angle),
      face: polar(o, FACES * size, angle),
      lineFrom: polar(o, ORBIT * size + MOON * size * 1.6, angle),
      lineTo: polar(o, FACES * size - FACE * size * 1.1, angle),
      label: polar(o, rLabel, angle),
    };
  });
  const date =
    s.dateAngle === null
      ? null
      : {
          moon: polar(o, ORBIT * size, s.dateAngle),
          lineFrom: polar(o, EARTH * size, s.dateAngle),
          lineTo: polar(o, ORBIT * size - MOON * size * 1.8, s.dateAngle),
        };
  return { places, arrowFrom: polar(o, ORBIT * size, 16), arrowTo: polar(o, ORBIT * size, 29), date, caption: pt(0, -(rLabel + s.small * 4.6)) };
}

/** The cycle's geometry: site.wasm's answer (module 48, op 4801), or cycleFrameTs when the module is not in. */
const CYCLE_IN = new Float64Array(5);

export function cycleFrame(s: CycleInput): CycleFrame {
  CYCLE_IN[0] = s.size;
  CYCLE_IN[1] = s.text;
  CYCLE_IN[2] = s.small;
  CYCLE_IN[3] = s.dateAngle === null ? 0 : 1;
  CYCLE_IN[4] = s.dateAngle ?? 0;
  const out = fastKept(4801, CYCLE_IN);
  if (out === NO_WASM) return cycleFrameTs(s);
  return decodeCycle(out, s);
}

/** The module's answer, decoded (see moon_cycle.rs for the layout). */
export function decodeCycle(f: Float64Array, s: CycleInput): CycleFrame {
  // read by index, in the module's order: eight places of 11 numbers (angle, then five points), the arrow, the date's three
  // points and the caption (no closure per number: this runs once a redraw)
  const places: CyclePlace[] = [];
  let at = 0;
  for (let i = 0; i < 8; i++, at += 11) {
    places.push({
      angle: f[at]!,
      orbit: pt(f[at + 1]!, f[at + 2]!),
      face: pt(f[at + 3]!, f[at + 4]!),
      lineFrom: pt(f[at + 5]!, f[at + 6]!),
      lineTo: pt(f[at + 7]!, f[at + 8]!),
      label: pt(f[at + 9]!, f[at + 10]!),
    });
  }
  const arrowFrom = pt(f[at]!, f[at + 1]!);
  const arrowTo = pt(f[at + 2]!, f[at + 3]!);
  const moon = pt(f[at + 4]!, f[at + 5]!);
  const dateLineFrom = pt(f[at + 6]!, f[at + 7]!);
  const dateLineTo = pt(f[at + 8]!, f[at + 9]!);
  const caption = pt(f[at + 10]!, f[at + 11]!);
  const date = s.dateAngle === null ? null : { moon, lineFrom: dateLineFrom, lineTo: dateLineTo };
  return { places, arrowFrom, arrowTo, date, caption };
}
