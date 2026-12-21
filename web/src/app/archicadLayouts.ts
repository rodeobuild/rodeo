// The drawings Archicad places on its layouts, made viewports on the layouts' sheet layers: each shows a story's design layer,
// or the hidden design layer a section, elevation, detail or worksheet came in on, at its scale, turned and cropped as
// Archicad places it, with the classes its view's layer combination hides. No DOM: the import's worker runs it (archicadImport.ts).

import type { BBox, EditSession, NewViewport, Pt, Visibility } from "@rodeo.build/vwx";
import { shapeBounds, unionBounds } from "@rodeo.build/vwx/bounds";
import type { ArchicadPlacedView, ArchicadView } from "@rodeo.build/archicad/building";

/** The model's views that have placed drawings, and the layers they and the storeys came in on. */
export interface Layouts {
  readonly views: readonly ArchicadView[];
  /** the layer of each view, and of each storey */
  readonly viewLayers: readonly string[];
  readonly storeyLayers: readonly string[];
  /** the class of each category (its name's), and the class None */
  readonly classes: readonly (number | undefined)[];
  readonly none: number | undefined;
}

/** Makes every placed drawing's viewport, as part of the change under way; how many, and how many the drawing refused. */
export function placeDrawings(s: EditSession, layouts: Layouts): { made: number; failed: number } {
  const { views, viewLayers, storeyLayers, classes, none } = layouts;
  const names: { id: string; name: string }[] = [];
  const drawn = new Map<string, BBox | null>();
  let made = 0;
  let failed = 0;
  const visibilities = (hidden: readonly number[]): NewViewport["classes"] => {
    const off = new Set(hidden);
    const set = new Map<number, Visibility>();
    if (none !== undefined) set.set(none, "visible");
    classes.forEach((index, category) => {
      if (index !== undefined) set.set(index, off.has(category) ? "hidden" : "visible");
    });
    return [...set].map(([index, visibility]) => ({ index, visibility }));
  };
  views.forEach((view, i) => {
    for (const p of view.drawings ?? []) {
      const layer = p.storey !== undefined ? storeyLayers[p.storey] : p.view !== undefined ? viewLayers[p.view] : undefined;
      if (layer === undefined) {
        failed++;
        continue;
      }
      if (p.unsized && !drawn.has(layer)) drawn.set(layer, unionBounds(s.doc.objects(layer).flatMap((o) => (o.parentId === null && o.shape ? (shapeBounds(o.shape) ?? []) : []))));
      const { box, at } = framed(p, drawn.get(layer) ?? null);
      try {
        const id = s.createViewport(viewLayers[i], {
          scale: p.scale,
          box,
          at,
          rotation: (p.angle * 180) / Math.PI,
          layers: [{ id: layer, visibility: "visible" }],
          // without its view's own combination, the classes hidden in the project are hidden in it too (each keeps its own)
          classes: p.hidden ? visibilities(p.hidden) : none === undefined ? [] : [{ index: none, visibility: "visible" }],
          classIndex: classes[p.category],
        });
        if (p.outline) s.setViewportCrop(id, p.outline);
        names.push({ id, name: p.name });
        made++;
      } catch {
        failed++;
      }
    }
  });
  nameAll(s, names);
  return { made, failed };
}

/**
 * A placed drawing's frame and the point at its middle. One Archicad hasn't drawn yet has a placeholder for a frame, which it
 * fits to the drawing at its first update, holding the drawing's anchor: `drawn` is what is drawn in the view it shows.
 */
export function framed(p: Pick<ArchicadPlacedView, "box" | "at" | "scale" | "angle" | "unsized">, drawn: BBox | null): { box: BBox; at: Pt } {
  if (!p.unsized || !drawn || p.angle || !(drawn.x1 > drawn.x0) || !(drawn.y1 > drawn.y0)) return { box: p.box, at: p.at };
  const across = ((p.unsized - 1) % 3) / 2;
  const down = Math.floor((p.unsized - 1) / 3) / 2;
  const width = (drawn.x1 - drawn.x0) / p.scale;
  const height = (drawn.y1 - drawn.y0) / p.scale;
  const x0 = p.box.x0 + (p.box.x1 - p.box.x0) * across - width * across;
  const y1 = p.box.y1 - (p.box.y1 - p.box.y0) * down + height * down;
  return { box: { x0, y0: y1 - height, x1: x0 + width, y1 }, at: { x: (drawn.x0 + drawn.x1) / 2, y: (drawn.y0 + drawn.y1) / 2 } };
}

/** Names the viewports as their drawings are named, " (2)", " (3)"… after a name the drawing already uses. */
function nameAll(s: EditSession, wanted: readonly { readonly id: string; readonly name: string }[]): void {
  // a view's drawing is called what its layer is, mostly
  const used = new Map([...s.doc.layers(), ...s.doc.classes()].map((x) => [x.name, 1]));
  let left = wanted.filter((w) => w.name);
  for (let round = 0; left.length && round < 100; round++) {
    const tried = left.map(({ id, name }) => {
      const n = (used.get(name) ?? 0) + 1;
      used.set(name, n);
      return { id, name: n === 1 ? name : `${name} (${n})` };
    });
    const ok = s.setObjectNames(tried);
    left = left.filter((_, i) => !ok[i]);
  }
}
