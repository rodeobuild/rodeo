// An Archicad project made into a Rodeo drawing: the file read by ranges and decoded
// (@rodeo.build/archicad/read), turned into a building model (@rodeo.build/archicad/building) and written
// into a blank millimetre drawing (buildingWrite.ts), handed back as a .vwx file's bytes. Drafting
// in views that aren't a story's plan goes on a layer per view after that: a hidden design layer
// for each detail, worksheet, section and elevation, and for each schedule, 3D view and file on a layout, a sheet layer for each layout, with a viewport for
// each drawing Archicad places on it (archicadLayouts.ts). A file the
// module's gate takes (32 to 128 MB: @rodeo.build/archicad/buildingRoute) is read whole and made into
// the same model in one archicad.wasm call instead, faster on its first call and warm. No DOM,
// so the worker that runs a whole import off the page (archicadImport.worker.ts, started by
// plnImport.ts) and the checks share it.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type EditSession } from "@rodeo.build/vwx";
import { archicadBuilding, type ArchicadCamera, type ArchicadLineCounts, type ArchicadModel, type ArchicadView } from "@rodeo.build/archicad/building";
import { archicadBuildingOfFile, routesBuilding } from "@rodeo.build/archicad/buildingRoute";
import { paletteOf, paletteTable } from "@rodeo.build/archicad/model";
import { imageFillKeys, libraryImages, textureKeys } from "@rodeo.build/archicad/imageColors";
import type { DashedLine } from "@rodeo.build/archicad/lineTypes";
import { drawOrderOf } from "@rodeo.build/vwx/drawOrder";
import { decodesPictures, imageFillColors, surfaceTextureImages } from "./archicadPictures.ts";
import { withPartPictures } from "@rodeo.build/archicad/partPictures";
import { readArchicad } from "@rodeo.build/archicad/read";
import { lineStyleMaker, type StyleMaker } from "@rodeo.build/vwx/dashes";
import { isRof, type ReadRange } from "@rodeo.build/archicad/pln";
import { archicadFacts, bytesMissing, type ArchicadFacts } from "@rodeo.build/archicad/fileFacts";
import { isTrialLocked, readLegacyHead } from "@rodeo.build/archicad/legacy";
import { placeDrawings } from "./archicadLayouts.ts";
import { scheduleSheet } from "./archicadSchedules.ts";
import { addViewFiles, readViewFiles } from "./archicadViewFiles.ts";
import { addGradientFilled, type BuildingWritten, writeBuilding } from "./buildingWrite.ts";
import type { RangeSource } from "./rangePort.ts";
import { cameInEmpty } from "./readerFailure.ts";

export interface ArchicadDrawing {
  /** the drawing, as a .vwx file */
  bytes: Uint8Array;
  /** the project's name */
  name: string;
  written: BuildingWritten;
  /** what was left out, by kind, with how many */
  skipped: Record<string, number>;
  /** what was approximated */
  notes: string[];
  /** the project's cameras, for the drawing's saved views */
  cameras: ArchicadCamera[];
  /** how many drawn lines took a dashed style, and how many of the symbol line types' lines were drawn as runs or solid */
  lines: ArchicadLineCounts;
  /** what the file holds, in counts, for its report: given only when it came in empty (nothing but its layouts' title blocks) */
  reader?: ArchicadFacts;
}

/** What the worker is sent (the file, or a port to read it through: rangePort.ts, and the modules the page has compiled: formatWasm.ts) and answers. */
export type ArchicadRequest = { source: RangeSource; name: string; modules?: Record<string, WebAssembly.Module> };
export type ArchicadReply = { type: "progress"; step: string } | { type: "done"; drawing: ArchicadDrawing } | { type: "error"; message: string; details?: ArchicadFacts };

/**
 * The Archicad version an older file (before 17, which has no "ROF FDB " signature) was saved by, or
 * null when it says none from 4 to 16. Projects, archives and templates from before 17 start "WW"
 * (Windows) or "mm" (Mac), a u16, then the version times 1000 as a little-endian u32 in both (6500
 * for Archicad 6.5, 11000 for 11, 12001 for 12: seen in Graphisoft's own example files); failing
 * that, a version named in the first bytes, as "Archicad 15" would be.
 */
export function olderArchicadVersion(head: Uint8Array): number | null {
  const marker = head.length >= 8 ? String.fromCharCode(head[0], head[1]) : "";
  if (marker === "WW" || marker === "mm" || marker === "MM") {
    const stored = (head[4] | (head[5] << 8) | (head[6] << 16) | (head[7] << 24)) >>> 0;
    if (stored >= 4000 && stored < 17000) {
      const major = Math.floor(stored / 1000);
      const minor = Math.floor((stored % 1000) / 100);
      return minor ? major + minor / 10 : major;
    }
  }
  let text = "";
  for (let i = 0; i < head.length; i++) text += head[i] >= 32 && head[i] < 127 ? String.fromCharCode(head[i]) : " ";
  const m = /archicad\s*v?(\d{1,2})\b/i.exec(text);
  const version = m ? Number(m[1]) : NaN;
  return Number.isInteger(version) && version >= 4 && version < 17 ? version : null;
}

/**
 * Why a file that isn't an Archicad 17+ file doesn't open. A trial copy of Archicad enciphers the model of the projects it saves
 * (@rodeo.build/archicad/legacy), and only that copy, on the computer that saved them, can open them: that is said, so the
 * file isn't taken for one Rodeo can't read yet.
 */
export async function olderArchicadRefusal(read: ReadRange): Promise<string> {
  const legacy = await readLegacyHead(read).catch(() => null);
  if (legacy && isTrialLocked(legacy)) return `Saved by a trial copy of Archicad ${legacy.version}, which locks its projects to the computer that saved them, so only that copy can open it.`;
  const version = legacy?.version ?? olderArchicadVersion(await read(0, 0x10000));
  return version === null ? "it isn't an Archicad 17 or later file" : `Saved by Archicad ${version}. Rodeo reads Archicad 17 and later. Save it again there, or as IFC.`;
}

/** A file that stops before its last block does: what a copy or a download that was broken off leaves. */
const CUT_SHORT = "the file is cut short. Copy or download it again.";

/** An error with what the file holds, for its report. */
function withDetails(message: string, details: ArchicadFacts): Error {
  return Object.assign(new Error(message), { details });
}

/**
 * The drawing of the Archicad file `fileName` of `size` bytes, read by `read`; `progress` hears each step. A file that is cut
 * short is refused saying so when it can't be read or nothing drawn is left in it, and noted when something is.
 */
export async function archicadDrawing(read: ReadRange, size: number, fileName: string, progress?: (step: string) => void): Promise<ArchicadDrawing> {
  if (!isRof(await read(0, 8))) throw new Error(await olderArchicadRefusal(read));
  const s = openVwx(blankDrawing("mm"));
  // how many bytes short of its last block the file ends
  const cut = { missing: 0 };
  let model: ArchicadModel;
  try {
    model = (await routedModel(read, size, fileName, s, cut, progress)) ?? (await typeScriptModel(read, size, fileName, s, cut, progress));
  } catch (err) {
    const facts = await archicadFacts(read, size).catch((): ArchicadFacts => ({}));
    throw withDetails(facts.missingBytes ? CUT_SHORT : err instanceof Error ? err.message : String(err), facts);
  }
  // the dashed line types are made in the drawing first, then each dashed shape takes its style
  const styleOf = lineStylesOf(s);
  const planScale = s.doc.layers().find((l) => l.kind === "design")?.scale ?? 100;
  styleOf.prime(
    model.drawing.flatMap((i) => (i.lineType ? [i.lineType] : [])),
    planScale,
  );
  for (const item of model.drawing) if (item.lineType) item.attrs = { ...item.attrs, lineStyle: styleOf(item.lineType, planScale) };
  const written = writeBuilding(s, model, progress);
  let onSheets = 0;
  if (model.views.length) {
    const files = await readViewFiles(s, model.views, () => progress?.("Reading the placed pictures"));
    progress?.("Drawing the views");
    const made = writeViews(s, model.views, files, model.categories, written, styleOf);
    written.drawing += made.all;
    onSheets = made.onSheets;
  }
  // a new project holds its layouts' title blocks: they alone are no content, so what is only on sheets doesn't count
  const empty = cameInEmpty({ ...written, drawing: written.drawing - onSheets }, true);
  const reader = empty ? await archicadFacts(read, size) : undefined;
  if (empty && reader?.missingBytes) throw withDetails(CUT_SHORT, reader);
  progress?.("Saving the drawing");
  const notes = cut.missing ? ["the file is cut short, so part of it is missing", ...model.notes] : model.notes;
  return { bytes: s.doc.toBytes(), name: model.name, written, skipped: model.skipped, notes, cameras: model.cameras, lines: model.lineCounts, ...(reader ? { reader } : {}) };
}

/**
 * The building model from archicad.wasm in one call on the whole file (@rodeo.build/archicad/buildingRoute), for a file its gate
 * sends there; null for any other, or one the module hands back (the TypeScript then reads it: typeScriptModel).
 */
async function routedModel(read: ReadRange, size: number, fileName: string, s: EditSession, cut: { missing: number }, progress?: (step: string) => void): Promise<ArchicadModel | null> {
  if (!routesBuilding(size)) return null;
  progress?.("Reading the project");
  const bytes = await read(0, size);
  cut.missing = bytesMissing(bytes);
  progress?.("Sorting the elements");
  return archicadBuildingOfFile(bytes, fileName, paletteTable(s), decodesPictures() ? { decoder: { imageFillColors, surfaceTextureImages }, paletteOf: paletteOf(s) } : undefined);
}

/** The building model read by ranges (readArchicad), with its pictures decoded, and made by archicadBuilding. */
async function typeScriptModel(read: ReadRange, size: number, fileName: string, s: EditSession, cut: { missing: number }, progress?: (step: string) => void): Promise<ArchicadModel> {
  let shown = -1;
  const r = await readArchicad(
    read,
    size,
    (fraction) => {
      const percent = Math.floor(fraction * 100);
      if (percent !== shown) progress?.(`Reading the project (${(shown = percent)}%)`);
    },
    progress,
    (missing) => (cut.missing = missing),
  );
  progress?.("Sorting the elements");
  const imageColors = await imageFillColors(libraryImages(r, imageFillKeys(r)));
  const textureImages = await surfaceTextureImages(libraryImages(r, textureKeys(r)));
  return withPartPictures(archicadBuilding(r, fileName, paletteOf(s), imageColors, textureImages), () => r.library ?? [], decodesPictures() ? { surfaceTextureImages } : undefined);
}

/**
 * The line style of each dashed line type (lineTypes.ts), made in the drawing. A fixed line type's dashes are paper
 * millimetres; a model-scaled one's are model millimetres, laid on paper at the scale the line is drawn at (a plan's
 * or a design view's, 1:scale; a sheet is drawn at 1). The makers are kept per scale, so each line type is made once.
 */
function lineStylesOf(s: EditSession): ((line: DashedLine, scale: number) => number) & { prime(lines: readonly DashedLine[], scale: number): void } {
  const fixed = lineStyleMaker(s, 1, 1);
  const scaled = new Map<number, StyleMaker<DashedLine | null>>();
  const makerAt = (scale: number): StyleMaker<DashedLine | null> => {
    let styleOf = scaled.get(scale);
    if (!styleOf) scaled.set(scale, (styleOf = lineStyleMaker(s, 1, scale)));
    return styleOf;
  };
  const styleOf = (line: DashedLine, scale: number): number => (line.scaled ? makerAt(scale)(line) : fixed(line));
  // the patterns of a list of lines, gathered in one module call per maker before they are styled (see dashesCache)
  styleOf.prime = (lines: readonly DashedLine[], scale: number): void => {
    fixed.prime(lines.filter((l) => !l.scaled));
    const scaledLines = lines.filter((l) => l.scaled);
    if (scaledLines.length) makerAt(scale).prime(scaledLines);
  };
  return styleOf;
}

/**
 * Each view's drafting on a layer of its own, in its categories' classes, over its pictures and PDF pages (`files`), with a
 * worksheet of a schedule's or an index's table, then the
 * layouts' drawings as viewports of those layers and the storeys' (`written`), as one change; how many objects were made, and
 * how many of them are on the layouts' sheets.
 */
function writeViews(
  s: EditSession,
  views: readonly ArchicadView[],
  files: Awaited<ReturnType<typeof readViewFiles>>,
  categories: readonly { name: string }[],
  written: Pick<BuildingWritten, "layers" | "failed">,
  styleOf: (line: DashedLine, scale: number) => number,
): { all: number; onSheets: number } {
  const { failed } = written;
  const classes = new Map(s.doc.classes().map((c) => [c.name, c.index]));
  const taken = new Set(s.doc.layers().map((l) => l.name));
  const planScale = s.doc.layers().find((l) => l.kind === "design")?.scale ?? 100;
  const viewLayers: string[] = [];
  let made = 0;
  let onSheets = 0;
  const gradients = new Map<string, number>();
  // a layer's or a worksheet's name can't be any name the drawing uses (a class, a symbol, a saved view), not only another
  // layer's: a view named like a story's class ("First Floor") is refused, so it takes the next " (n)" free
  const named = <T>(base: string, make: (name: string) => T): T => {
    for (let n = 1; ; n++) {
      const name = n === 1 ? base : `${base} (${n})`;
      if (taken.has(name)) continue;
      taken.add(name);
      try {
        return make(name);
      } catch (err) {
        if (n > 1000 || !/already (used|a layer name)/.test(String(err))) throw err;
      }
    }
  };
  s.batch(() => {
    for (const view of views) {
      // a view placed on a layout is drawn for the scale it is placed at (a detail at 1:10 has texts for 1:10)
      const scale = view.scale ?? planScale;
      // a schedule's or an index's table is a worksheet too, made first so that it has its name
      if (view.table) {
        try {
          const { table } = view;
          named(view.name, (name) => s.createWorksheet(scheduleSheet(name, table)));
        } catch {
          failed["schedules' worksheets"] = (failed["schedules' worksheets"] ?? 0) + 1;
        }
      }
      const layer = named(view.name, (name) => s.createLayer(name, view.sheet ? "sheet" : "design", view.sheet ? 1 : scale));
      viewLayers.push(layer);
      // the model stays in view; a detail or section is there to turn on
      if (!view.sheet) s.setLayerVisibility(layer, "hidden");
      // its pictures and PDF pages lie under its lines and texts
      const placedFiles = files.get(view);
      if (placedFiles) {
        const put = addViewFiles(s, layer, scale, placedFiles, classes.get("Archicad Layer") ?? classes.get("None"));
        made += put.made;
        if (put.failed) failed["pictures and PDFs on layouts"] = (failed["pictures and PDFs on layouts"] ?? 0) + put.failed;
      }
      const before = made;
      // the view's items in drawing order (@rodeo.build/archicad/building sorts them): a run is consecutive items of one
      // category and one stacking level, written as one change, so nothing is written across a change of level; a
      // gradient item is written on its own, where it stands
      type Run = { category: number; level: number | null; items: ArchicadView["items"] } | { gradient: ArchicadView["items"][number] };
      const runs: Run[] = [];
      for (const item of view.items) {
        if (item.gradient) {
          runs.push({ gradient: item });
          continue;
        }
        const level = drawOrderOf(item)?.[0] ?? null;
        const last = runs.at(-1);
        if (last && "items" in last && last.category === item.category && last.level === level) last.items.push(item);
        else runs.push({ category: item.category, level, items: [item] });
      }
      for (const run of runs) {
        if ("gradient" in run) {
          const item = run.gradient;
          const attrs = item.lineType ? { ...item.attrs, lineStyle: styleOf(item.lineType, view.sheet ? 1 : scale) } : item.attrs;
          if (addGradientFilled(s, gradients, layer, item.shape, classes.get(categories[item.category]?.name ?? ""), attrs, item.gradient!)) made++;
          else failed["2D objects"] = (failed["2D objects"] ?? 0) + 1;
          continue;
        }
        const { items } = run;
        const cls = classes.get(categories[run.category]?.name ?? "");
        const attrs = items.map((i) => (i.lineType ? { ...i.attrs, lineStyle: styleOf(i.lineType, view.sheet ? 1 : scale) } : i.attrs));
        try {
          made += s.addObjects(
            layer,
            items.map((i) => i.shape),
            cls,
            attrs,
          ).length;
        } catch {
          for (const [k, i] of items.entries()) {
            try {
              s.addObject(layer, i.shape, cls, attrs[k]);
              made++;
            } catch {
              failed["2D objects"] = (failed["2D objects"] ?? 0) + 1;
            }
          }
        }
      }
      if (view.sheet) onSheets += made - before;
    }
    const placed = placeDrawings(s, { views, viewLayers, storeyLayers: written.layers, classes: categories.map((c) => classes.get(c.name)), none: classes.get("None") });
    made += placed.made;
    onSheets += placed.made;
    if (placed.failed) failed["drawings on layouts"] = (failed["drawings on layouts"] ?? 0) + placed.failed;
    // a layout is drawn from its page's bottom left corner; a sheet's page is centred on its origin
    views.forEach((view, i) => {
      if (!view.page) return;
      try {
        s.setSheetPage(viewLayers[i], view.page);
      } catch {
        return; // a page the drawing can't take: the sheet keeps its own, and its contents their place
      }
      const all = s.doc.objects(viewLayers[i]).flatMap((o) => (o.parentId === null ? [o.id] : []));
      if (all.length) s.moveObjects(all, -view.page.width / 2, -view.page.height / 2);
    });
  });
  return { all: made, onSheets };
}

