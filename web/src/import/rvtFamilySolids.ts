// Reads the extrusions of a Revit family (.rfa): each one's start and end offset from the extrusion's own
// saved parameters, in millimetres. Revit's extrusion is a sketch's closed loops pushed from a start offset to
// an end offset; this reader gives the offsets and counts the extrusions whose offsets are missing or out of
// order. It does not read the sketch: no loop, no sketch plane and no mesh come from it yet (see
// docs/formats/rvt.md, Family extrusions), so nothing here is drawn.
//
// What is measured (2026-12-08), on Autodesk's and Magnetar's family samples from 2020 (the release of their
// BasicFileInfo; in the families under version-samples/rvt/family/):
//   - the class of an extrusion is "ExtrusionElem": rvt-rs's census (savedParameters) names the records
//     of that class, which hold a Revit extrusion's parameters, and the schema in Formats/Latest carries
//     the same name. magnetar_Column_Square.rfa has 1, magnetar_Column_Square_Tollerance.rfa 2 and
//     magnetar_I_Single-Flush.rfa 3; the 2027 families (AdaptivePanel, DiagnosticTripod-1point) have none.
//   - two built-in parameters of an extrusion hold its offsets in feet as doubles: -1001800 (its start)
//     and -1001801 (its end). The column extrusions (both columns, 0 to 9 ft, 2743.2 mm) are not checked
//     against a drawing; the door panels' (0 to 0.0820209973753 ft, which is 25.0 mm, one inch, and
//     -0.25 to -0.0827 ft on a third) agree with a panel's thickness. Which of the two is the start is a
//     guess from the order: the lower value is the start on all six extrusions read, and an extrusion
//     whose end is below its start is refused. The built-in ids' names are not in this repository.
//   - the extrusion's own record framing (its head, its sketch's id and the sketch's curves) is not read:
//     the 2027 framing of rvtFormElem.ts is measured on 2027 records only. So an extrusion's loops are not
//     read here, and each extrusion is counted in loopsNotRead.

import { MM_PER_FOOT } from "./rvtFormElem.ts";
import type { SavedParametersReader } from "./rvtRecords.ts";

/** The class rvt-rs's census names an extrusion's records by. */
export const EXTRUSION_CLASS = "ExtrusionElem";
/** The built-in parameter that holds an extrusion's start offset, in feet (a double). */
export const EXTRUSION_START_PARAMETER = -1001800;
/** The built-in parameter that holds an extrusion's end offset, in feet (a double). */
export const EXTRUSION_END_PARAMETER = -1001801;

/** One extrusion: the offsets of its sketch's solid along the sketch plane's normal, in millimetres. */
export interface FamilyExtrusion {
  /** the record's ElementId (the census's source_element_id) */
  id: number;
  startMm: number;
  endMm: number;
}

/** What the family's extrusions give, and what was counted and left out. */
export interface FamilyExtrusions {
  /** the extrusions whose two offsets are read and in order (start not above end) */
  extrusions: FamilyExtrusion[];
  /** the records of the extrusion class the census gives */
  classed: number;
  /** left out: an extrusion with no start or no end offset as a double */
  missingOffset: number;
  /** left out: an extrusion whose end is below its start */
  outOfOrder: number;
  /** the loops of each extrusion are not read yet, so none of the extrusions is drawn */
  loopsNotRead: number;
}

/** The census's ids: 0 to maxId, the same range recordCensus reads. */
const DEFAULT_MAX_ID = 3_000_000;

/** The shape of one saved parameter as savedParameters gives it (the fields read here). */
interface SavedParameter {
  parameter_id: number;
  source_class?: string | null;
  source_element_id?: number;
  storage_type?: string;
  value?: unknown;
}

/** The double a saved parameter holds, or null when it is no double. */
function doubleOf(params: readonly SavedParameter[], parameterId: number): number | null {
  const p = params.find((q) => q.parameter_id === parameterId && q.storage_type === "Double");
  if (!p || typeof p.value !== "number" || !Number.isFinite(p.value)) return null;
  return p.value;
}

/**
 * The extrusions of the Revit family `bytes`, from the census of its element records (rvt-rs's
 * savedParameters over the ids 0 to maxId). A family with no extrusion gives an empty list. The reader
 * opens `bytes` again for the call, as recordCensus does.
 */
export function rvtFamilyExtrusions(rvt: SavedParametersReader, bytes: Uint8Array, maxId = DEFAULT_MAX_ID): FamilyExtrusions {
  const ids = new Float64Array(maxId + 1);
  for (let i = 0; i <= maxId; i++) ids[i] = i;
  const out = JSON.parse(rvt.savedParameters(bytes, ids, null)) as { elements?: Record<string, SavedParameter[]> };
  const result: FamilyExtrusions = { extrusions: [], classed: 0, missingOffset: 0, outOfOrder: 0, loopsNotRead: 0 };
  for (const [key, params] of Object.entries(out.elements ?? {})) {
    if (!params.length || params[0].source_class !== EXTRUSION_CLASS) continue;
    result.classed++;
    const id = params[0].source_element_id ?? Number(key);
    const start = doubleOf(params, EXTRUSION_START_PARAMETER);
    const end = doubleOf(params, EXTRUSION_END_PARAMETER);
    if (start === null || end === null) {
      result.missingOffset++;
      continue;
    }
    if (end < start) {
      result.outOfOrder++;
      continue;
    }
    result.extrusions.push({ id, startMm: start * MM_PER_FOOT, endMm: end * MM_PER_FOOT });
    result.loopsNotRead++;
  }
  result.extrusions.sort((a, b) => a.id - b.id);
  return result;
}
