// Numbering doors and windows, as plain data: the order they are numbered in, the labels ("01", "02"…) and the next free
// number of a kind. No session in here, so numbering.check.ts runs under Node; index.ts holds the dialog and the drawing.

export type Order = "lrtb" | "drawn";

/** a door or window to number: its id and its insertion point (mm, the drawing's own frame) */
export interface NumberItem {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

export interface NumberSpec {
  /** the first number */
  readonly start: number;
  /** the least number of digits: 2 gives "01"; a longer number is not cut short */
  readonly digits: number;
  readonly order: Order;
}

/** Objects whose tops lie within this many mm of a row's top are one row (1 m: a row of doors on one wall line). */
export const ROW_BAND = 1000;

/** a number as a label, padded with zeros to `digits` */
export function formatLabel(n: number, digits: number): string {
  const s = String(Math.trunc(n));
  return s.length >= digits ? s : "0".repeat(digits - s.length) + s;
}

/**
 * The items in the order they are numbered: "lrtb" reads the drawing like a page, top row first (a row is the items
 * within ROW_BAND of its top one), each row left to right; "drawn" keeps the order they came in.
 */
export function orderItems(items: readonly NumberItem[], order: Order): NumberItem[] {
  if (order === "drawn") return [...items];
  const byTop = [...items].sort((a, b) => b.y - a.y || a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out: NumberItem[] = [];
  let i = 0;
  while (i < byTop.length) {
    const top = byTop[i].y;
    let j = i;
    while (j < byTop.length && top - byTop[j].y <= ROW_BAND) j++;
    out.push(...byTop.slice(i, j).sort((a, b) => a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
    i = j;
  }
  return out;
}

/** the labels for `items` in their order, counting up from `spec.start` */
export function numberPlan(items: readonly NumberItem[], spec: NumberSpec): { id: string; label: string }[] {
  return orderItems(items, spec.order).map((item, i) => ({ id: item.id, label: formatLabel(spec.start + i, spec.digits) }));
}

/** the next free number after the whole numbers among `labels` (1 when there are none); labels that aren't numbers are skipped */
export function nextNumber(labels: readonly string[]): number {
  let max = 0;
  for (const label of labels) {
    const n = Number(label.trim());
    if (Number.isInteger(n) && n > max) max = n;
  }
  return max + 1;
}
