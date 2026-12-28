// A SketchUp file's flat section planes (its level section planes, which the reader gives as `sections`) made
// Rodeo's horizontal section viewports, as View › Create Horizontal Section Viewport makes them: one per plane, cut
// at its height, looking the way the plane faces (down on it when its normal points up, up from below when down),
// each named as the plane is named in the file. They go on one new sheet layer, side by side.

import type { MeshSection } from "@rodeo.build/format";
import type { BBox } from "@rodeo.build/vwx";
import { attempt, setActiveLayer } from "./commands.ts";
import { firstFree, viewportNamesTaken } from "./createViewport.ts";
import { sectionView, type SectionFrame } from "@rodeo.build/geom/sectionCut";
import { addSectionViewport, nextSpot, sectionHalves, sectionMeshes } from "./sectionViewport.ts";
import { store } from "./state.ts";

/** how far beyond each plane the view reaches: all of what lies below it, as the dialog's default */
const ALL = Infinity;
const EVERYWHERE = { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity } satisfies BBox;

/** the frame a flat plane is cut through: its height on plan, looking down or up at it, across the whole model */
function frameOf(section: MeshSection): SectionFrame {
  const origin: [number, number, number] = [0, 0, section.height];
  if (section.look === "down") return { origin, right: [1, 0, 0], up: [0, 1, 0], toward: [0, 0, -1], depth: ALL, across: EVERYWHERE };
  // looking up from below, with the right hand still to the right: its up is -y
  return { origin, right: [1, 0, 0], up: [0, -1, 0], toward: [0, 0, 1], depth: ALL, across: EVERYWHERE };
}

/**
 * Makes one horizontal section viewport per flat plane on a new sheet layer. Called once the model is in the drawing
 * (the cuts are taken from it). Returns how many were made; the planes whose cut is empty are left out.
 */
export function placeFlatSections(sections: readonly MeshSection[]): number {
  const session = store.session;
  if (!sections.length || !session) return 0;
  const meshes = sectionMeshes();
  if (!meshes.length) return 0;
  const doc = session.doc;
  const design = doc.layers().find((l) => l.id === store.activeLayerId && l.kind === "design") ?? doc.layers().find((l) => l.kind === "design");
  const scale = design?.scale || 1;
  const cut = sections.flatMap((section) => {
    const drawing = sectionView(meshes, frameOf(section));
    return drawing.box ? [{ section, drawing: { ...drawing, box: drawing.box } }] : [];
  });
  if (!cut.length) return 0;
  // a name a drawing's object holds is taken too (an upright plane's group is named as the plane), not only the viewports'
  const taken = new Set([...viewportNamesTaken(doc), ...doc.layers().flatMap((l) => doc.objects(l.id).flatMap((o) => (o.name ? [o.name] : [])))]);
  const keep = store.activeLayerId;
  const made = attempt("Import SketchUp section planes", (s) =>
    s.batch(() => {
      const sheetId = s.createLayer(firstFree("Sheet", new Set(doc.layers().map((l) => l.name))), "sheet");
      return cut.map(({ section, drawing }) => {
        const base = section.name;
        const name = taken.has(base) ? firstFree(base, taken) : base;
        taken.add(name);
        const { halfW, halfH } = sectionHalves(drawing.box, scale);
        const mid = nextSpot(sheetId, halfW, halfH);
        const box = drawing.box;
        const at = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
        return addSectionViewport(s, sheetId, { drawing, scale, mid, at, name, label: null });
      });
    }),
  );
  if (!made) return 0;
  if (keep && store.activeLayerId !== keep) setActiveLayer(keep);
  return made.value.length;
}
