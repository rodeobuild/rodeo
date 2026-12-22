// The census of a few Revit classes' element ids, from rvt-rs's savedClassIds (web/vendor/rvt-rs, the rvt-wasm binding
// in scripts/rvt-wasm.patch): the ids from 0 to maxId whose records are of each class and hold a saved parameter, read
// from those records alone. The grids and the levels need only their own classes' ids, so this replaces the full
// census (savedParameters over the same ids), which decoded and serialized every parameter of every element in the file:
// 2.9 s of a 34 MB Revit project against about a second here. The two agree on each class's ids (rvtRecordGrids.check.ts
// and rvtRecordLevels.check.ts compare them on the public samples).

/** The part of the rvt-rs module the class census needs. */
export interface ClassIdsReader {
  savedClassIds(bytes: Uint8Array, maxId: number, classes: string[], limits: unknown): string;
}

/** The ids of each class asked for, ascending, by the class's name (its Revit class, as a saved parameter's source_class). */
export type RecordClassIds = Record<string, number[]>;

/** The ids of the records of `classes` in the file `bytes`, over the ids 0 to maxId (the census's range). */
export function classIdsOfFile(rvt: ClassIdsReader, bytes: Uint8Array, classes: readonly string[], maxId = 3_000_000): RecordClassIds {
  return JSON.parse(rvt.savedClassIds(bytes, maxId, [...classes], null)) as RecordClassIds;
}
