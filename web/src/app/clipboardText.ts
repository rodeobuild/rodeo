// The system clipboard's text for a copy, made in slices so that a copy of many objects does not hold the page
// (commands.ts publishCopy). The text is the one JSON.stringify gives for the copy.

import type { ClipboardData } from "@rodeo.build/vwx";

/** Lets the page draw and take input before the next slice of work. */
export const nextTask = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

/** Records per slice of the text: each slice is a task of its own. */
export const TEXT_SLICE = 32;

/** JSON.stringify(data), its records' text made TEXT_SLICE at a time with a task between the slices: the same text. */
export async function jsonInSlices(data: ClipboardData): Promise<string> {
  // the head with no records, where the records' array is empty: `"records":[]` can't occur inside a string (its quotes are escaped)
  const head = JSON.stringify({ ...data, records: [] });
  const key = '"records":[';
  const at = head.indexOf(key) + key.length;
  const parts: string[] = [];
  for (let k = 0; k < data.records.length; k += TEXT_SLICE) {
    if (k > 0) await nextTask();
    parts.push(JSON.stringify(data.records.slice(k, k + TEXT_SLICE)).slice(1, -1));
  }
  return head.slice(0, at) + parts.join(",") + head.slice(at);
}

