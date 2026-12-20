// The routed readers: parseAcisReport (and parseAcis, which is its bodies) through acis.wasm once a program has handed
// the module to wasm.ts, else through read.ts. The same report either way. tokenizeAcis stays in TypeScript: its records
// are a sparse list the survey walks by name, not a model.

import type { BrepBody } from "@rodeo.build/brep";
import { NO_WASM } from "@rodeo.build/format";
import { parseAcisReport as parseAcisReportTs, type AcisOptions, type AcisReport } from "./read.ts";
import { wasm } from "./wasm.ts";

/** As read.ts's parseAcisReport, through acis.wasm when it is loaded. */
export function parseAcisReport(data: Uint8Array, options: AcisOptions = {}): AcisReport {
  const report = wasm.call(0, [data, options.mmPerUnit ?? null]);
  return report === NO_WASM ? parseAcisReportTs(data, options) : (report as AcisReport);
}

/** As read.ts's parseAcis, through acis.wasm when it is loaded. */
export function parseAcis(data: Uint8Array, options: AcisOptions = {}): BrepBody[] {
  return parseAcisReport(data, options).bodies.slice();
}
