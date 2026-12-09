// @rodeo.build/plan: tells Chief Architect .plan files by their first bytes, and names the program version that saved one,
// so a refusal can say which version it is. Rodeo does not read the model, so the format has no reader and no writer here.
// No DOM and no Node APIs. Its functions are also in Rust (plan.wasm), which gives the same values once handed to `wasm`.

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import { planSpec } from "./info.ts";
import { chiefPlanRefusal as chiefPlanRefusalTs, chiefPlanSave as chiefPlanSaveTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { planSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

type ChiefSave = { save: number; version: string | null } | null;

/**
 * What a Chief Architect .plan's first bytes say: the save version, and the program version it is known by (null for a save
 * version not listed here). Null when the bytes are not that layout.
 */
export function chiefPlanSave(bytes: Uint8Array): ChiefSave {
  const chief = wasm.call(0, [bytes]);
  return chief === NO_WASM ? chiefPlanSaveTs(bytes) : (chief as ChiefSave);
}

/**
 * The refusal for a Chief Architect .plan, which names the version that saved it and says what to export instead. Null when
 * the name is not a .plan or the bytes are not Chief Architect's layout, so the caller keeps its own refusal.
 */
export function chiefPlanRefusal(name: string, bytes: Uint8Array): string | null {
  const refusal = wasm.call(1, [name, bytes]);
  return refusal === NO_WASM ? chiefPlanRefusalTs(name, bytes) : (refusal as string | null);
}

/** Chief Architect plans: identified and refused by version; no read, no write. */
export const plan: FormatLib = { ...planSpec };
