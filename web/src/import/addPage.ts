// A placed PDF page's shapes (pdfPage.ts's pageShapes) put into a drawing with no store, toasts or view: the converter's
// placers (convert/place.ts) and the Archicad import (app/archicadViewFiles.ts) share it. It is the headless side of
// app/pdfImport.ts's commitPage: when that changes, change this too.

import type { Attributes, EditSession, TextStyle } from "@rodeo.build/vwx";
import { gradientFills } from "@rodeo.build/pdf/pdfGradient";
import { dashesCache, type StyleMaker } from "@rodeo.build/vwx/dashes";
import { setLayerProps } from "../app/raster/layerProps.ts";
import type { PageShapes } from "./pdfPage.ts";

/**
 * The page's shapes added to `layerId` in one add, each on the class `classOf` gives its PDF layer: its colours in the
 * drawing's colour table, its dashes as line types, its texts' faces, gradients and see-through opacities. Returns the
 * objects' ids in the shapes' order. Called inside a batch.
 */
export function addPage(s: EditSession, layerId: string, page: PageShapes, classOf: (layer: string | undefined) => number | undefined, paperInchesPerPoint: number): string[] {
  // the page's colours exactly, added to the colour table as the app adds them (pdfImport's commitPage)
  const coarse = colorBudget(page.colors, MAX_PDF_COLORS);
  const unique = [...new Set(coarse)];
  const added = s.addColors(unique);
  const byHex = new Map(unique.map((c, i) => [c, added[i]] as const));
  const palette = coarse.map((c) => byHex.get(c) ?? 0);
  const styleOf = pdfLineStyles(s, paperInchesPerPoint);
  styleOf.prime(page.dashes.flatMap((d) => (d ? [d] : [])));
  const looks = page.attrs.map((a, i) => {
    if (!a) return a;
    const c: Partial<Attributes> = { ...a };
    if (c.penFore !== undefined) c.penFore = palette[c.penFore];
    if (c.fillFore !== undefined) c.fillFore = palette[c.fillFore];
    if (c.fillBack !== undefined) c.fillBack = palette[c.fillBack];
    const dash = page.dashes[i];
    return dash ? { ...c, lineStyle: styleOf(dash) } : c;
  });
  const ids = s.addObjects(layerId, page.shapes, page.layers.map(classOf), looks);
  gradientFills(s, ids, page.grads);
  textFaces(s, ids, page.faces);
  for (const pct of new Set(page.seeThrough.values())) setLayerProps(s, [...page.seeThrough].filter(([, v]) => v === pct).map(([i]) => ids[i]), { opacity: pct });
  return ids;
}

/** Most colours one placed page adds to the drawing's colour table; past it, its colours are rounded to fewer levels (pdfImport's MAX_PDF_COLORS). */
const MAX_PDF_COLORS = 4096;

/**
 * Colours ("#rrggbb") as they are, or, when there are more than `max` different ones, each channel rounded to steps of
 * 2, 4, 8… levels until no more than `max` are left. The same rule as app/pdfImport.ts's colorBudget; keep them in step.
 */
function colorBudget(colors: readonly string[], max: number): string[] {
  let out = [...colors];
  for (let step = 2; new Set(out).size > max && step <= 128; step *= 2) {
    out = colors.map((c) => "#" + [1, 3, 5].map((i) => Math.min(255, Math.round(parseInt(c.slice(i, i + 2), 16) / step) * step).toString(16).padStart(2, "0")).join(""));
  }
  return out;
}

/**
 * Gives the placed texts their face, bold and italic (pdfImport's textFaces): texts alike take one step, and a face the
 * drawing's font list lacks is left out while bold and italic are kept.
 */
function textFaces(s: EditSession, ids: readonly string[], faces: ReadonlyMap<number, TextStyle>): void {
  const alike = new Map<string, { style: TextStyle; ids: string[] }>();
  for (const [i, style] of faces) {
    const id = ids[i];
    if (id === undefined) continue;
    const key = `${style.font ?? ""}|${style.bold ? 1 : 0}|${style.italic ? 1 : 0}`;
    const group = alike.get(key);
    if (group) group.ids.push(id);
    else alike.set(key, { style, ids: [id] });
  }
  for (const { style, ids: some } of alike.values()) {
    try {
      s.setTextStyle(some, style);
    } catch {
      const { font: _, ...rest } = style;
      if (rest.bold || rest.italic) s.setTextStyle(some, rest);
    }
  }
}

/**
 * The line style a PDF dash pattern (points, dash positive and gap negative) draws with (pdfImport's pdfLineStyles): one
 * of the drawing's line types with the same dashes on paper, or a new one named after the pattern. Made without the
 * editor's previews, as lineStyleMaker makes a DXF's line types here.
 */
function pdfLineStyles(s: EditSession, paperInchesPerPoint: number): StyleMaker<readonly number[]> {
  const made = new Map<string, number>();
  const dashesOf = dashesCache(paperInchesPerPoint);
  const styleOf = (pattern: readonly number[]): number => {
    const dashes = dashesOf.of(pattern);
    if (!dashes) return 2;
    const key = dashes.join(",");
    const known = made.get(key);
    if (known !== undefined) return known;
    const same = s.doc.lineTypes().find((t) => t.dashes.length === dashes.length && t.dashes.every((v, i) => Math.abs(v - dashes[i]) <= 1e-6 * Math.max(1, v)));
    let style = same?.style ?? 2;
    if (!same) {
      const base = `PDF dash ${pattern.map((d) => Math.round(Math.abs(d) * 100) / 100).join(" ")}`;
      const taken = (n: string): boolean =>
        s.doc.classes().some((c) => c.name === n) || s.doc.layers().some((l) => l.name === n) || s.doc.resources().some((r) => r.name === n);
      const name = [base, ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${base} ${n}`)].find((n) => !taken(n));
      try {
        if (name) style = -s.createLineType(name, dashes, new Map());
      } catch {
        // a line type that cannot be made draws solid
      }
    }
    made.set(key, style);
    return style;
  };
  return Object.assign(styleOf, { prime: (patterns: readonly (readonly number[])[]) => dashesOf.prime(patterns) });
}
