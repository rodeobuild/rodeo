// Modify > Surfaces > Stair Opening: cuts a stair's plan footprint out of the slab whose underside is at the stair's top,
// as Clip Surface cuts a hole in a slab. The footprint is the stair's 3D solids seen from above, joined (a stair's
// rails and newels come in too, so the opening is their plan). One undo step; moving the stair afterwards doesn't move it.

import polygonClipping from "polygon-clipping";
import type { EditSession, Pt } from "@rodeo.build/vwx";
import { attempt } from "./commands.ts";
import { store } from "./state.ts";
import { toast } from "./toast.ts";
import { buildingOf } from "../features/building/engine.ts";
import { valuesOf } from "../features/building/kind.ts";
import { layersThickness, parseLayers } from "../features/building/layers.ts";
import { cutHoleIn } from "./surfaces.ts";

/** mm: how far a slab's underside may sit from the stair's top and still be the slab above it */
const TOP_TOLERANCE = 100;

const elevationOf = (s: EditSession, layerId: string): number => s.doc.layers().find((l) => l.id === layerId)?.elevation ?? 0;

/** The one selected object when it is a stair, else null. */
function selectedStair(): string | null {
  const s = store.session;
  if (!s || store.selection.size !== 1) return null;
  const id = [...store.selection][0];
  return buildingOf(s, id)?.kind.name === "Rodeo Stair" ? id : null;
}

export function canStairOpening(): boolean {
  return selectedStair() !== null;
}

/** The stair's plan footprint: its 3D triangles seen from above, joined into rings (each one's outer ring). */
function footprintOf(s: EditSession, stair: string): Pt[][] {
  const polys: [number, number][][][] = [];
  for (const m of s.doc.model3d()) {
    if (String(m.objectId) !== stair) continue;
    const t = m.triangles;
    for (let i = 0; i + 8 < t.length; i += 9) {
      const ring: [number, number][] = [
        [t[i], t[i + 1]],
        [t[i + 3], t[i + 4]],
        [t[i + 6], t[i + 7]],
      ];
      const area = (ring[1][0] - ring[0][0]) * (ring[2][1] - ring[0][1]) - (ring[2][0] - ring[0][0]) * (ring[1][1] - ring[0][1]);
      if (Math.abs(area) > 1e-3) polys.push([ring]);
    }
  }
  if (!polys.length) return [];
  const [first, ...rest] = polys;
  const joined = polygonClipping.union(first, ...rest);
  return joined.map((poly) => poly[0].map(([x, y]) => ({ x, y })));
}

/** The slabs whose underside is at `top` (mm, absolute), to within TOP_TOLERANCE. */
function slabsAt(s: EditSession, top: number): string[] {
  const out: string[] = [];
  for (const layer of s.doc.layers()) {
    for (const o of s.doc.objects(layer.id)) {
      const found = buildingOf(s, o.id);
      if (found?.kind.name !== "Rodeo Slab") continue;
      const v = valuesOf(found.kind, found.values);
      const underside = elevationOf(s, layer.id) + v.num("Top") - layersThickness(parseLayers(v.text("Layers")));
      if (Math.abs(underside - top) <= TOP_TOLERANCE) out.push(o.id);
    }
  }
  return out;
}

/** Stair Opening: the selected stair's footprint is cut out of the slab above its top. */
export function stairOpening(): void {
  const stair = selectedStair();
  const s0 = store.session;
  if (!stair || !s0) return;
  const found = buildingOf(s0, stair)!;
  const obj = s0.doc.object(stair);
  const top = (obj ? elevationOf(s0, obj.layerId) : 0) + valuesOf(found.kind, found.values).num("Height");
  const rings = footprintOf(s0, stair);
  const slabs = slabsAt(s0, top);
  if (!rings.length) {
    toast("The stair has no plan to cut with.", "info");
    return;
  }
  if (!slabs.length) {
    toast("No slab is at the stair's top.", "info");
    return;
  }
  const r = attempt("Stair Opening", (s) =>
    s.batch(() => {
      let cut = false;
      for (const id of slabs) for (const ring of rings) if (cutHoleIn(s, id, ring)) cut = true;
      return cut;
    }),
  );
  if (r && !r.value) toast("The stair doesn't reach a slab above it.", "info");
}
