// Layer effects ('lfx2'): which effects a layer has and whether each is switched on. An effect is
// listed when its entry says it is present (Photoshop keeps the settings of every effect it has
// ever had in the block; only the present ones are on the layer). The effects' settings (colours,
// sizes, angles, blend modes) are not read here. No DOM here.

import { Reader } from "./bytes.ts";
import { descriptor, type Descriptor } from "./descriptor.ts";

/** One effect of a layer: its name, whether its own switch is on, and whether it is drawn (its switch and the layer's master switch). */
export interface PsdEffect {
  readonly name: string;
  readonly enabled: boolean;
  readonly shown: boolean;
}

/**
 * The effect keys of an 'lfx2' block and the names Photoshop's Layer Style dialog gives them. A
 * single effect is one entry under its key; the Multi keys hold a list of entries.
 */
const EFFECT_KEYS: ReadonlyMap<string, string> = new Map([
  ["DrSh", "Drop Shadow"],
  ["dropShadowMulti", "Drop Shadow"],
  ["IrSh", "Inner Shadow"],
  ["innerShadowMulti", "Inner Shadow"],
  ["OrGl", "Outer Glow"],
  ["IrGl", "Inner Glow"],
  ["ebbl", "Bevel and Emboss"],
  ["SoFi", "Color Overlay"],
  ["solidFillMulti", "Color Overlay"],
  ["GrFl", "Gradient Overlay"],
  ["gradientFillMulti", "Gradient Overlay"],
  ["patternFill", "Pattern Overlay"],
  ["ChFX", "Satin"],
  ["FrFX", "Stroke"],
  ["frameFXMulti", "Stroke"],
]);

/**
 * The effects of a layer's 'lfx2' block, in the file's order: each present effect with its own
 * switch and whether it is drawn (its switch on and the layer's master switch on). An unreadable
 * block gives no effects.
 */
export function effectsOf(data: Uint8Array): PsdEffect[] {
  try {
    const r = new Reader(data);
    r.u32("effects version");
    r.u32("effects descriptor version");
    const d: Descriptor = descriptor(r);
    const master = d.get("masterFXSwitch") !== false;
    const out: PsdEffect[] = [];
    for (const [key, value] of d) {
      const name = EFFECT_KEYS.get(key);
      if (name === undefined) continue;
      const items = Array.isArray(value) ? value : [value];
      for (const item of items) {
        if (!(item instanceof Map) || item.get("present") !== true) continue;
        const enabled = item.get("enab") === true;
        out.push({ name, enabled, shown: enabled && master });
      }
    }
    return out;
  } catch {
    return [];
  }
}
