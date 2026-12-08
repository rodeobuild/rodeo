// A census of the element records in a Revit file, by Revit class, from rvt-rs's saved-parameter
// reader (savedParameters in web/vendor/rvt-rs). rvt-rs turns only some records into elements (the
// model's entities); the reader also knows every other record by its id, and says which Revit class
// it is (each parameter's source_class: "Grid", "Level", "DBViewPlan", "FamilyInstance", ...). The
// census counts those, so a class rvt-rs gives no elements for (grids, views, sheets, schedules)
// still shows whether the file holds any. A record's name and geometry are not in its parameters,
// so this says how many there are and not what they are.
//
// Used by rvtRecords.check.ts; the import doesn't read it yet.

/** One saved parameter as savedParameters gives it (only the fields the census reads). */
interface SavedParameter {
  parameter_id: number;
  source_class?: string | null;
  storage_type?: string;
  value?: unknown;
}

/** The part of the rvt-rs module the census needs. */
export interface SavedParametersReader {
  savedParameters(bytes: Uint8Array, ids: Float64Array, limits: unknown): string;
}

export interface RecordCensus {
  /** how many records of each Revit class, by the class's name (source_class) */
  classes: Record<string, number>;
  /** the FamilyInstance records of each category, by the category's ElementId (the built-in parameter -1140362) */
  familyCategories: Record<string, number>;
  /** how many ids were looked up; the census covers ids 0 to maxId */
  maxId: number;
}

/** The built-in parameter that holds a family instance's category ElementId in a saved record. */
export const CATEGORY_PARAMETER = -1140362;

/** Built-in category ElementIds (BuiltInCategory) confirmed on the public samples: the count of family
 * instances of each equals rvt-rs's count of the matching IFC class in the same file (LittleHouse 2022:
 * one door and one window; rst 2016 to 2027: 370 structural framing, which rvt-rs reads as beams, and 30
 * structural columns, which it reads as columns). */
export const CATEGORY_IDS: Readonly<Record<string, string>> = {
  "-2000023": "Doors",
  "-2000014": "Windows",
  "-2001320": "Structural Framing",
  "-2001330": "Structural Columns",
};

/**
 * Counts the records of each class over the ids 0 to maxId. A record is an id savedParameters returns
 * with at least one parameter; the rest have none (no record, or one with no saved parameters). The
 * reader opens `bytes` again for the call, so a census costs one read of the file. A file of a release
 * rvt-rs doesn't read gives an empty census.
 */
export function recordCensus(rvt: SavedParametersReader, bytes: Uint8Array, maxId = 3_000_000): RecordCensus {
  const ids = new Float64Array(maxId + 1);
  for (let i = 0; i <= maxId; i++) ids[i] = i;
  const out = JSON.parse(rvt.savedParameters(bytes, ids, null)) as { elements?: Record<string, SavedParameter[]> };
  const classes: Record<string, number> = {};
  const familyCategories: Record<string, number> = {};
  for (const params of Object.values(out.elements ?? {})) {
    if (!params.length) continue;
    const cls = params[0].source_class ?? "(none)";
    classes[cls] = (classes[cls] ?? 0) + 1;
    if (cls === "FamilyInstance") {
      const category = params.find((p) => p.parameter_id === CATEGORY_PARAMETER);
      if (category) {
        const key = String(category.value);
        familyCategories[key] = (familyCategories[key] ?? 0) + 1;
      }
    }
  }
  return { classes, familyCategories, maxId };
}
