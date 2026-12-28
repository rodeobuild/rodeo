// The door or window a click on the 3D model is in, where the model draws it as part of its wall:
// the wall's faces run through the opening, so the face hit belongs to the wall (or to a wall piece,
// or the group of a door's parts). In 2D the same point picks the door (hittest.ts openingAt); this
// is the 3D side of it. The point must lie in the opening's gap in its wall (the band across the
// wall, the plan extent of the door or window, and its height: a door's leaf up to its height, a
// window between its sill and head). Anywhere else on the wall the wall is picked, as before.
// Used by View3D.objectOfHit through View3D.openingOf (app.ts).

import { kindOf, paramsOf } from "./doorWindow.ts";
import { inOpeningGap, openingHeights, type Point3 } from "./doorWindowDraw.ts";
import { appContext } from "./ext.ts";
import { store } from "./state.ts";

/** Vectorworks' wall object type (see scene.ts) */
const WALL_TYPE = 68;

/**
 * The door or window whose opening in its wall holds `p`, for a face of `owner` (an object of the
 * wall, or the wall itself) hit at `p`, world mm; null when none does.
 */
export function openingAt3d(owner: string, p: Point3): string | null {
  const session = store.session;
  const scene = appContext()?.scene;
  if (!session || !scene) return null;
  const doc = session.doc;
  const first = doc.object(owner);
  if (!first) return null;
  // the walls this face may belong to: the object itself, or the walls above it (a wall piece, a group of a door's parts)
  const walls = new Set<string>();
  let cur: string | null = owner;
  for (let i = 0; i < 3 && cur; i++) {
    const o = doc.object(cur);
    if (!o) break;
    if (o.type === WALL_TYPE) walls.add(cur);
    cur = o.parentId ?? null;
  }
  if (walls.size === 0) return null;
  const layerId = first.layerId;
  const elevation = doc.layers().find((l) => l.id === layerId)?.elevation ?? 0;
  for (const { id, wall, bbox } of scene.openingEntries(layerId)) {
    if (!walls.has(wall) || !bbox) continue;
    const w = doc.wall(wall);
    if (!w) continue;
    // a Rodeo door or window has its heights in its parameters; any other opening (a plug-in door from another program)
    // has none the editor reads, so only its plan extent counts, as in 2D
    const kind = doc.object(id)?.parentId === wall ? kindOf(doc, id) : null;
    const params = kind === null ? null : paramsOf(doc, id);
    const heights = kind !== null && params ? openingHeights(params, kind) : null;
    if (!inOpeningGap(p, w, bbox, heights, elevation)) continue;
    return id;
  }
  return null;
}

