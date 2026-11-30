// For the Node checks of the Rhino library (*.check.ts beside lib/): runs a Rhino Python script with
// the computer's python3, over the same vs module as a Vectorworks script (vsCheck.ts), with the
// Rhino library first on the import path. Rhino checks import from here, not from vsCheck.ts directly.
// Run them from web/: npx tsx src/features/python/rhino/foundation.check.ts

import { ranVs, runVs, type VsOutcome, type VsRun } from "../vsCheck.ts";

export { blankSnapshot, LAYER, type SnapObject, type Snapshot, type VsOutcome, type VsRun } from "../vsCheck.ts";

/** Runs a Rhino Python script and gives its outcome (its own error is in outcome.error, not thrown). */
export function runRhino(code: string, run: VsRun = {}): VsOutcome {
  return runVs(code, { ...run, dialect: "rhino" });
}

/** Runs a Rhino Python script and fails the check with the script's own error when it has one. */
export function ranRhino(code: string, run: VsRun = {}): VsOutcome {
  return ranVs(code, { ...run, dialect: "rhino" });
}
