// The Count Tool's data: its count groups and marks, saved with the drawing on the canvas picture in a
// "Photoshop Count" record (two text fields: the groups and the marks, as JSON). Marks are kept as
// drawing points so the overlay can draw them without decoding a picture.

import type { EditSession, ObjectInfo, RecordFieldSpec } from "@rodeo.build/vwx";
import { store } from "../../state.ts";
import { setRecordOn } from "./samplerData.ts";
import { firstGroup, type CountGroup, type CountMark } from "@rodeo.build/raster/measure/countMath";

/** The record format the counts are saved in, and its fields. */
export const COUNT_FORMAT = "Photoshop Count";
export const COUNT_FIELDS: readonly RecordFieldSpec[] = [
  { name: "Groups", kind: "text", value: "[]" },
  { name: "Marks", kind: "text", value: "[]" },
];

/** The count groups and marks saved on picture `obj` (the first group alone when it has none yet). */
export function countsOn(obj: ObjectInfo | null): { groups: CountGroup[]; marks: CountMark[] } {
  const doc = store.session?.doc;
  if (!obj || !doc) return { groups: [firstGroup()], marks: [] };
  const rec = doc.records(obj.id).find((r) => r.name === COUNT_FORMAT);
  const read = (name: string): unknown => {
    const raw = rec?.fields.find((f) => f.name === name)?.value;
    if (typeof raw !== "string") return [];
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return [];
    }
  };
  const groups = read("Groups");
  const marks = read("Marks");
  const cleanGroups = Array.isArray(groups)
    ? groups.filter((g): g is CountGroup => !!g && typeof g.name === "string" && typeof g.color === "string" && typeof g.shown === "boolean")
    : [];
  const cleanMarks = Array.isArray(marks)
    ? marks.filter((m): m is CountMark => !!m && typeof m.x === "number" && typeof m.y === "number" && typeof m.group === "number" && m.group < cleanGroups.length)
    : [];
  return { groups: cleanGroups.length ? cleanGroups : [firstGroup()], marks: cleanMarks };
}

/** Saves the groups and marks on picture `id`. Call inside one undo step (attempt). */
export function writeCounts(s: EditSession, id: string, groups: readonly CountGroup[], marks: readonly CountMark[]): void {
  setRecordOn(s, id, COUNT_FORMAT, COUNT_FIELDS, {
    Groups: JSON.stringify(groups.map((g) => ({ name: g.name, color: g.color, shown: g.shown }))),
    Marks: JSON.stringify(marks.map((m) => ({ x: m.x, y: m.y, group: m.group }))),
  });
}

/** The Count Tool's marker and label sizes, remembered in this browser (they are the tool's settings, not the drawing's). */
export const countSizes: { marker: number; label: number } = { marker: 4, label: 12 };
const SIZES_KEY = "openvwx.measure.count";

/** Reads the remembered sizes (the defaults when there are none). */
export function loadCountSizes(): void {
  try {
    const saved = JSON.parse(localStorage.getItem(SIZES_KEY) ?? "null") as { marker?: unknown; label?: unknown } | null;
    if (saved && typeof saved.marker === "number") countSizes.marker = Math.min(10, Math.max(1, saved.marker));
    if (saved && typeof saved.label === "number") countSizes.label = Math.min(72, Math.max(8, saved.label));
  } catch {
    // no storage: the defaults
  }
}

/** Remembers the sizes for next time. */
export function saveCountSizes(): void {
  try {
    localStorage.setItem(SIZES_KEY, JSON.stringify(countSizes));
  } catch {
    // kept for this session only
  }
}
