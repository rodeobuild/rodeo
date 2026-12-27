// A DXF or DWG drawing's layouts, made Rodeo's sheets once the model is in (dxfImport.ts placeDrawing). Each layout
// becomes a sheet layer of its paper size, named as the layout is (or with a number when a layer or class has that
// name). Each viewport on it is a plan viewport of the design layer the model came in on, at its scale, looking at
// the model point it looks at, turned as it is turned and cropped to its clip boundary, with the classes of the layers
// frozen in it hidden there. The paper's own objects (title block, notes) are placed on the sheet by the caller's
// placement, which is the same path the model takes. A viewport looking from the side or in 3D is drawn as a plan, and
// one whose clip boundary can't be read as its full rectangle; both are counted.

import type { BBox, Pt } from "@rodeo.build/vwx";
import type { DxfDrawing, DxfLayout, DxfLayoutViewport } from "@rodeo.build/dxf/read";
import { attempt } from "./commands.ts";
import { firstFree, viewportClassesOf, viewportNamesTaken } from "./createViewport.ts";
import { classRefsOf } from "./classRefs.ts";
import { store } from "./state.ts";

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
        s.setSheetPage(sheet, { width: layout.width, height: layout.height });
        for (const vp of layout.viewports) {
          const box = boxOf(vp, layout);
          const hidden = hiddenClasses(allClasses, vp.frozen);
          if (!box || !(vp.scale >= 1e-3 && vp.scale <= 1e6)) {
            skipped++;
            continue;
          }
          try {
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

/** A scale with no more digits than a drawing scale needs (1:10 rather than 1:9.99999). */
function tidy(scale: number): number {
  const digits = Math.max(0, 4 - Math.ceil(Math.log10(scale)));
  return Number(scale.toFixed(digits));
}
