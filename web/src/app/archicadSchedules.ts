// The worksheet of a schedule an Archicad import brings in (@rodeo.build/archicad/schedules has its table): its texts in their
// rows and columns, as Archicad last drew them. The schedule's picture on its layout is the import's view of it
// (archicadImport.ts); a worksheet draws no lines, no pictures and only one height of row, so it is not what stands there.

import type { NewWorksheet } from "@rodeo.build/vwx";
import type { ScheduleTable } from "@rodeo.build/archicad/schedules";

const POINTS = 72 / 25.4;
/** points: a row of a worksheet's own text (Create Schedule's); the schedule's are as high as the pictures in them */
const ROW = 14;

export function scheduleSheet(name: string, table: ScheduleTable): NewWorksheet {
  // each side of a column rounded, not its width: many narrow columns stay as wide together
  let left = 0;
  const widths = table.widths.map((w) => {
    const from = Math.round(left * POINTS);
    left += w;
    return Math.max(1, Math.round(left * POINTS) - from);
  });
  return {
    name,
    widths,
    rowHeight: ROW,
    rows: table.rows.map((row) => row.map((cell) => cell && { value: cell.text.replace(/[\r\n\u2028\u2029]+/g, " "), align: cell.justify === "full" ? "left" : cell.justify })),
    merges: table.merges.map(([row0, col0, row1, col1]) => ({ from: { row: row0, col: col0 }, to: { row: row1, col: col1 } })),
  };
}
