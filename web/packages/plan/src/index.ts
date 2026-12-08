// @rodeo.build/plan: tells Chief Architect .plan files by their first bytes, and names the program version that saved one,
// so a refusal can say which version it is. Rodeo does not read the model, so the format has no reader and no writer here.
// No DOM and no Node APIs.

import type { FormatLib } from "@rodeo.build/format";
import { planSpec } from "./info.ts";

export { planSpec } from "./info.ts";
export { chiefPlanRefusal, chiefPlanSave } from "./read.ts";

/** Chief Architect plans: identified and refused by version; no read, no write. */
export const plan: FormatLib = { ...planSpec };
