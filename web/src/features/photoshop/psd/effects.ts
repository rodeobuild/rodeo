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

/**
 * The legacy 'lrFX' effects (Photoshop before the 'lfx2' block): each effect's block has its own
 * switch at a fixed byte, and the 'cmnS' block's visible byte is the layer's master switch. An effect
 * is listed when its switch is on (the legacy block has no 'present' flag), and drawn when the master
 * switch is on too. The six types below are the ones checked against the public files (psd-tools reads
 * the same blocks); any other type is skipped by its length.
 */
const LEGACY_EFFECTS: ReadonlyMap<string, { readonly name: string; readonly enabledAt: number }> = new Map([
  ["dsdw", { name: "Drop Shadow", enabledAt: 38 }],
  ["isdw", { name: "Inner Shadow", enabledAt: 38 }],
  ["oglw", { name: "Outer Glow", enabledAt: 30 }],
  ["iglw", { name: "Inner Glow", enabledAt: 30 }],
  ["bevl", { name: "Bevel and Emboss", enabledAt: 55 }],
  ["sofi", { name: "Color Overlay", enabledAt: 23 }],
]);

/**
 * The effects of a layer's legacy 'lrFX' block: a version and a count, then each block as '8BIM', its
 * type, a length and its data. An unreadable block gives the effects read before it.
 */
export function legacyEffectsOf(data: Uint8Array): PsdEffect[] {
  const names: string[] = [];
  let master = true;
  try {
    const r = new Reader(data);
    r.u16("legacy effects version");
    const count = r.u16("legacy effects count");
    for (let i = 0; i < count; i++) {
      r.sig("a legacy effect signature");
      const type = r.sig("a legacy effect type");
      const n = r.u32("a legacy effect length");
      const body = r.take(n, "a legacy effect");
      if (type === "cmnS") {
        // a version, then the visible byte: the layer's master switch
        master = body.length > 4 && body[4] !== 0;
        continue;
      }
      const effect = LEGACY_EFFECTS.get(type);
      if (!effect || body.length <= effect.enabledAt || body[effect.enabledAt] === 0) continue;
      names.push(effect.name);
    }
  } catch {
    // the effects read before the bad block still count
  }
  return names.map((name) => ({ name, enabled: true, shown: master }));
}
