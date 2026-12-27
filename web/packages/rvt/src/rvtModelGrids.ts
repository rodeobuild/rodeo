// The grids rvt-rs gives with a Revit model: a Grid entity for each storey, holding the lines that cross it. rvtRecordGrids.ts
// reads the same lines from the records of the files whose layouts it knows; on the others it finds some of a file's grids, or
// none, and a half set is not drawn. fullerGrids fills such a read from the model's own grids.

import type { GridFile, GridLine } from "./rvtRecordGrids.ts";
import type { RvtModel } from "./rvtModel.ts";

/** One line of a Grid entity: its name and its ends in plan, feet; an arc has the point half way along it too. */
interface GridAxis {
  name: string;
  start_feet: [number, number];
  end_feet: [number, number];
  through_feet?: [number, number] | null;
}

/**
 * `grids` as read from the records when that is every grid of the file; else the model's own lines, each once, with those only the
 * records gave. It is complete when it has a straight line for each of the file's Grid records, as far as those are known.
 * An arc is not a line, so a file with one is still a set with some missing.
 */
export function fullerGrids(model: RvtModel, grids?: GridFile): GridFile | undefined {
  if (grids?.complete) return grids;
  const lines = new Map<string, GridLine>();
  const arcs = new Set<string>();
  for (const e of model.entities) {
    if (e.kind !== "Grid") continue;
    for (const axis of ((e as { axes?: GridAxis[][] }).axes ?? []).flat()) {
      if (axis.through_feet) arcs.add(axis.name);
      else if (!lines.has(axis.name)) lines.set(axis.name, lineOf(axis));
    }
  }
  if (!lines.size) return grids;
  // the records' own line where there is one: it knows its ElementId and its height
  for (const l of grids?.lines ?? []) lines.set(l.name, l);
  const all = [...lines.values()];
  const count = Math.max(grids?.ids.length ?? 0, all.length + arcs.size);
  const ids = grids && grids.ids.length === count ? grids.ids : Array.from({ length: count }, (_, i) => i);
  return { ids, lines: all, complete: all.length === count, failed: grids?.failed ?? 0 };
}

/** A line of the model's grids as one of the records': rvt-rs doesn't say which element it is, nor how high it stands. */
function lineOf({ name, start_feet: start, end_feet: end }: GridAxis): GridLine {
  const length = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1;
  return { id: 0, name, offset: 0, start, end, z_feet: [0, 0], direction: [(end[0] - start[0]) / length, (end[1] - start[1]) / length] };
}
