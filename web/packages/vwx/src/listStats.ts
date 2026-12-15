// What the edit path copies of the record lists, counted for web/src/app/commitCost.check.ts: each flat list an edit builds (a
// whole copy of the records: Plan.build, spliced, applyRuns, splicedRecs, rebuild's walk) adds its length to `copied`
// and one to `flat`. `dataFlat` counts the flat builds of the datas list (Model.datas, read by cold callers): an edit
// that stays on the Chunked list builds none. Only the check reads them; an edit costs one add per list it builds.

export const listStats = { copied: 0, flat: 0, dataFlat: 0 };

/** Counts a flat list of `length` records built by an edit. */
export function countFlat(length: number): void {
  listStats.copied += length;
  listStats.flat++;
}

/** Counts a flat build of the datas list (Model.datas), of `length` records. */
export function countDataFlat(length: number): void {
  listStats.copied += length;
  listStats.dataFlat++;
}
