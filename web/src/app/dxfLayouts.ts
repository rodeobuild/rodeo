// A DXF or DWG drawing's layouts, made Rodeo's sheets once the model is in (dxfImport.ts placeDrawing). Each layout
// becomes a sheet layer of its paper size, named as the layout is (or with a number when a layer or class has that
// name). Each viewport on it is a plan viewport of the design layer the model came in on, at its scale, looking at
// the model point it looks at, turned as it is turned and cropped to its clip boundary, with the classes of the layers
// frozen in it hidden there. The paper's own objects (title block, notes) are placed on the sheet by the caller's
// placement, which is the same path the model takes. A viewport looking from the side or in 3D is drawn as a plan, and
// one whose clip boundary can't be read as its full rectangle; both are counted. One looking from the side or in 3D
// that is set to hidden line or shaded (VIEWPORT 281) is the hidden-line section drawn of the model from its view
// (the nearest mode a Rodeo viewport has for it), as Make 2D Drawing draws its hidden lines.

import type { BBox, Pt } from "@rodeo.build/vwx";
import type { DxfDrawing, DxfLayout, DxfLayoutViewport } from "@rodeo.build/dxf/read";
import { attempt } from "./commands.ts";
import { firstFree, viewportClassesOf, viewportNamesTaken } from "./createViewport.ts";
import { classRefsOf } from "./classRefs.ts";
import { sectionView, type SectionDrawing, type SectionFrame } from "@rodeo.build/geom/sectionCut";
import { triangleBoxOf } from "@rodeo.build/geom/triangleBox";
import { addSectionViewport, sectionMeshes } from "./sectionViewport.ts";
import { store } from "./state.ts";

/** VIEWPORT render modes (281) drawn as a hidden-line view when the viewport looks from the side or in 3D: hidden line and the shaded ones */
const HIDDEN_LINE_OR_SHADED: readonly number[] = [2, 3, 4, 5, 6];

/** What came in from the layouts: the sheets made, their viewports, and what was drawn differently or left out. */
export interface SheetsPlaced {
  readonly sheets: number;
  readonly viewports: number;
  /** viewports looking from the side or in 3D, drawn as plans */
  readonly tilted: number;
  /** viewports with a clip boundary that couldn't be read, drawn as their rectangle */
  readonly clipped: number;
  /** viewports a scale or box the drawing could not take, left out */
  readonly skipped: number;
  /** the first sheet made, or null */
  readonly first: string | null;
}

const NOTHING: SheetsPlaced = { sheets: 0, viewports: 0, tilted: 0, clipped: 0, skipped: 0, first: null };

/**
 * Makes the drawing's layouts sheets, each with its viewports on the model that came in on `modelLayerId`, then places
 * each sheet's paper with `placePaper` (which places a layout's objects on the sheet it is given, as the model is placed).
 * The active layer stays the model's. Nothing is made for a drawing with no layouts.
 */
export function placeLayoutSheets(drawing: DxfDrawing, modelLayerId: string, placePaper: (layout: DxfLayout, sheetId: string) => boolean): SheetsPlaced {
  const layouts = drawing.layouts ?? [];
  if (layouts.length === 0 || !store.session) return NOTHING;
  const made = attempt("Import DXF layouts", (s) =>
    s.batch(() => {
      // a sheet's name is a layer's, so it is one that neither a layer nor a class has
      // the classes are read once: a viewport makes no class, so every viewport below sees this same list
      const allClasses = classRefsOf(s.doc);
      const taken = new Set([...viewportNamesTaken(s.doc), ...allClasses.map((c) => c.name)]);
      let tilted = 0;
      let clipped = 0;
      let skipped = 0;
      let viewports = 0;
      const sheets = layouts.map((layout) => {
        const name = taken.has(layout.name) ? firstFree(layout.name, taken) : layout.name;
        taken.add(name);
        const sheet = s.createLayer(name, "sheet", 1);
        try {
          s.setSheetPage(sheet, { width: layout.width, height: layout.height });
        } catch {
          // a page the drawing can't take keeps the sheet's own, and the other layouts still come in
        }
        for (const vp of layout.viewports) {
          const box = boxOf(vp, layout);
          const hidden = hiddenClasses(allClasses, vp.frozen);
          if (!box || !(vp.scale >= 1e-3 && vp.scale <= 1e6)) {
            skipped++;
            continue;
          }
          try {
            const solid = vp.tilted ? solidOf(vp, hiddenClasses(allClasses, vp.frozen)) : null;
            if (solid) {
              const id = addSectionViewport(s, sheet, { drawing: solid.drawing, scale: solid.scale, mid: vp.centre, at: solid.at, name: "", label: null, outside: true });
              s.setViewportBox(id, box);
              if (vp.clip) s.setViewportCrop(id, vp.clip);
              viewports++;
              continue;
            }
            const id = s.createViewport(sheet, {
              scale: tidy(vp.scale),
              box,
              at: vp.at,
              rotation: vp.rotation,
              layers: [{ id: modelLayerId, visibility: "visible" }],
              classes: [...viewportClassesOf(allClasses).filter((c) => !hidden.some((h) => h.index === c.index)), ...hidden],
              classIndex: store.activeClassIndex,
            });
            if (vp.clip) s.setViewportCrop(id, vp.clip);
            viewports++;
            if (vp.tilted) tilted++;
            if (vp.clipped) clipped++;
          } catch {
            // a viewport the document refuses is left out, and the others still go in
            skipped++;
          }
        }
        return { sheet, layout };
      });
      return { sheets, viewports, tilted, clipped, skipped };
    }),
  );
  if (!made) return NOTHING;
  const { sheets, viewports, tilted, clipped, skipped } = made.value;
  // each sheet's paper goes on it, as the model went on its layer
  for (const { sheet, layout } of sheets) placePaper(layout, sheet);
  return { sheets: sheets.length, viewports, tilted, clipped, skipped, first: sheets[0]?.sheet ?? null };
}

/** A viewport's box on its sheet, centred on the sheet's centre as the sheets are, or null when it has no size. */
function boxOf(vp: DxfLayoutViewport, layout: DxfLayout): BBox | null {
  if (!(vp.width > 0) || !(vp.height > 0)) return null;
  const c: Pt = vp.centre;
  const box = { x0: c.x - vp.width / 2, y0: c.y - vp.height / 2, x1: c.x + vp.width / 2, y1: c.y + vp.height / 2 };
  // a viewport reaching beyond the sheet is kept as it is, as AutoCAD shows it: the sheet crops it on the paper
  return layout.width > 0 && layout.height > 0 ? box : null;
}

/** The classes of the layers frozen in a viewport, each hidden there; a layer with no class of its own has nothing to hide. */
function hiddenClasses(all: readonly { readonly name: string; readonly index: number }[], frozen: readonly string[]): { index: number; visibility: "hidden" }[] {
  const out: { index: number; visibility: "hidden" }[] = [];
  for (const name of frozen) {
    const c = all.find((k) => k.name.toLowerCase() === name.toLowerCase());
    if (c && !out.some((h) => h.index === c.index)) out.push({ index: c.index, visibility: "hidden" });
  }
  return out;
}

/**
 * A viewport looking from the side or in 3D, set to hidden line or shaded, as the hidden-line section of the model
 * from its view: null (drawn as a plan) when it isn't set so, has no view to read, or the model has nothing in 3D.
 * The view is square to its direction, turned by its twist, its window centred on its view centre and as high as its
 * view height; the model is all behind the plane through the front of it, so nothing is cut.
 */
function solidOf(vp: DxfLayoutViewport, hidden: readonly { index: number }[]): { drawing: SectionDrawing & { box: BBox }; scale: number; at: Pt } | null {
  const v = vp.view3d;
  if (!v || !HIDDEN_LINE_OR_SHADED.includes(vp.style) || !(v.height > 0) || !(vp.height > 0) || !(vp.width > 0)) return null;
  const meshes = sectionMeshes(undefined, new Set(hidden.map((h) => h.index)));
  const box3 = triangleBoxOf(meshes.map((m) => m.triangles));
  if (!box3) return null;
  const len = Math.hypot(v.direction.x, v.direction.y, v.direction.z);
  if (!(len > 0)) return null;
  const d: [number, number, number] = [v.direction.x / len, v.direction.y / len, v.direction.z / len];
  const dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const cross = (a: readonly number[], b: readonly number[]): [number, number, number] => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
  // up: the world's z, else y, square to the direction, then turned back about it by the twist, as a plan's axes are
  // (viewportOf in the package's read.ts); right is up × direction
  let up0: [number, number, number] = [0, 0, 1];
  let k = dot(up0, d);
  if (Math.hypot(up0[0] - k * d[0], up0[1] - k * d[1], up0[2] - k * d[2]) < 1e-9) up0 = [0, 1, 0];
  k = dot(up0, d);
  const u = [up0[0] - k * d[0], up0[1] - k * d[1], up0[2] - k * d[2]];
  const ul = Math.hypot(u[0], u[1], u[2]);
  const un = [u[0] / ul, u[1] / ul, u[2] / ul];
  const t = (v.twist * Math.PI) / 180;
  const dc = cross(d, un);
  const up = [0, 1, 2].map((i) => Math.cos(t) * un[i]! - Math.sin(t) * dc[i]!) as [number, number, number];
  const right = cross(up, d);
  // the plane stands in front of the model, square to the direction, through the target moved toward the eye
  let behind = -Infinity;
  for (const x of [box3.lo[0], box3.hi[0]])
    for (const y of [box3.lo[1], box3.hi[1]])
      for (const z of [box3.lo[2], box3.hi[2]]) behind = Math.max(behind, dot([x - v.target.x, y - v.target.y, z - v.target.z], d));
  behind += 1;
  const origin: [number, number, number] = [v.target.x + d[0] * behind, v.target.y + d[1] * behind, v.target.z + d[2] * behind];
  const frame: SectionFrame = { origin, right, up, toward: [-d[0], -d[1], -d[2]], depth: Infinity, across: windowOf(v, vp) };
  const drawing = sectionView(meshes, frame, { hidden: true });
  if (!drawing.box) return null;
  return { drawing: { ...drawing, box: frame.across }, scale: v.height / vp.height, at: { x: v.target.x, y: v.target.y } };
}

/** The window a hidden-line view shows, across and up from its target: its view height high, as wide as its viewport, centred on its view centre. */
function windowOf(v: NonNullable<DxfLayoutViewport["view3d"]>, vp: DxfLayoutViewport): BBox {
  const w = (v.height * vp.width) / vp.height;
  return { x0: v.centre.x - w / 2, y0: v.centre.y - v.height / 2, x1: v.centre.x + w / 2, y1: v.centre.y + v.height / 2 };
}

/** A scale with no more digits than a drawing scale needs (1:10 rather than 1:9.99999). */
function tidy(scale: number): number {
  const digits = Math.max(0, 4 - Math.ceil(Math.log10(scale)));
  return Number(scale.toFixed(digits));
}
