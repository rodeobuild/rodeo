// Dims/Notes' Title Block Border (sheetBorderShapes.ts). Vectorworks makes a title block border
// object of it, its title block a layout linked to the drawing's project and sheet data; this draws
// what it shows, as plain 2D objects grouped in the active class, its sizes on paper times the
// layer's scale. On a sheet it is the size of the sheet's page and lies on it; at another size, or on
// a design layer (A1 at first), a click places it centred there. The pointer previews it. Esc cancels.

import type { LayerInfo, Pt } from "@rodeo.build/vwx";
import { MAX_ZONES, SHEET_SIZES, sheetBorder, type CropMarks, type SheetBorder } from "@rodeo.build/building/sheetBorderShapes";
import { attempt, setSelection } from "../commands.ts";
import { startBuildingWasm } from "../buildingWasm.ts";
import { store } from "../state.ts";
import { toast } from "../toast.ts";
import { resolve } from "../textFields.ts";
import { linkDrawnBlock, layoutIndex, makeLayout, placeTitleBlock } from "../titleBlockLayout.ts";
import { toolPrefs } from "../toolPrefs.ts";
import { BaseTool, type Painter, type PointerInfo } from "../tools.ts";
import { addPart, layerScale, preview, type Part } from "./detailing.ts";

type Options<T extends string> = readonly { readonly value: T; readonly label: string }[];
const pick = <T extends string>(list: Options<T>, v: string, fallback: T): T => list.find((o) => o.value === v)?.value ?? fallback;

const CROPS: Options<CropMarks> = [
  { value: "none", label: "None" },
  { value: "crops", label: "Crops" },
  { value: "outline", label: "Outline" },
  { value: "both", label: "Crops + Outline" },
];
const H_CENTRE = 2;
const H_LEFT = 1;
const V_CENTRE = 3;
/** mils in a mm, for line weights */
const MILS_PER_MM = 1000 / 25.4;

/** Today as the drawing's title blocks usually show it. */
const today = (): string => new Date().toISOString().slice(0, 10);

export class TitleBlockBorderTool extends BaseTool {
  readonly id = "tbborder";
  readonly cursor = "crosshair";
  /** a SHEET_SIZES id, "custom", or "page": the active sheet's own page */
  private size = "page";
  private custom = { width: 841, height: 594 };
  private portrait = false;
  private s: Omit<SheetBorder, "width" | "height" | "titleBlock"> = {
    fit: "outer",
    margins: { left: 20, right: 10, top: 10, bottom: 10 },
    across: 0,
    down: 0,
    lettersFrom: "top",
    numbersFrom: "left",
    labelSize: 3.5,
    markerLength: 5,
    showGrids: true,
    extensions: false,
    crop: "none",
    hideBorder: false,
  };
  private borderWeight = 0.7;
  private showBlock = true;
  private block = { factor: 1, project: "", sheetTitle: "", drawnBy: "", date: today(), scale: "", sheetNumber: "A-101" };
  private pointer: Pt | null = null;

  async preferences(): Promise<void> {
    const v = await toolPrefs(
      "Title Block Border Settings",
      [
        { kind: "choice", key: "size", label: "Sheet Size", value: this.size, options: [{ value: "page", label: "Sheet's Page" }, ...SHEET_SIZES.map((s) => ({ value: s.id, label: s.label })), { value: "custom", label: "Custom" }] },
        { kind: "length", key: "width", label: "Custom Width", value: this.custom.width },
        { kind: "length", key: "height", label: "Custom Height", value: this.custom.height },
        { kind: "choice", key: "orientation", label: "Orientation", value: this.portrait ? "portrait" : "landscape", options: [{ value: "landscape", label: "Landscape" }, { value: "portrait", label: "Portrait" }] },
        { kind: "choice", key: "fit", label: "Sheet Fit Mode", value: this.s.fit, options: [{ value: "outer", label: "Outer Border" }, { value: "inner", label: "Inner Border" }] },
        { kind: "length", key: "left", label: "Left Margin", value: this.s.margins.left, zero: true },
        { kind: "length", key: "right", label: "Right Margin", value: this.s.margins.right, zero: true },
        { kind: "length", key: "top", label: "Top Margin", value: this.s.margins.top, zero: true },
        { kind: "length", key: "bottom", label: "Bottom Margin", value: this.s.margins.bottom, zero: true },
        { kind: "check", key: "hide", label: "Hide border", value: this.s.hideBorder },
        { kind: "number", key: "weight", label: "Border Line Weight", value: this.borderWeight, min: 0.05, max: 5, unit: "mm" },
        { kind: "check", key: "grids", label: "Show grids", value: this.s.showGrids },
        { kind: "number", key: "down", label: "Vertical Zones", value: this.s.down, min: 0, max: MAX_ZONES },
        { kind: "choice", key: "letters", label: "Grid Text Order", value: this.s.lettersFrom, options: [{ value: "top", label: "Top to Bottom" }, { value: "bottom", label: "Bottom to Top" }] },
        { kind: "number", key: "across", label: "Horizontal Zones", value: this.s.across, min: 0, max: MAX_ZONES },
        { kind: "choice", key: "numbers", label: "Grid Number Order", value: this.s.numbersFrom, options: [{ value: "left", label: "Left to Right" }, { value: "right", label: "Right to Left" }] },
        { kind: "number", key: "labelSize", label: "Grid Label Size", value: this.s.labelSize, min: 0.5, max: 50, unit: "mm" },
        { kind: "length", key: "marker", label: "Grid Marker Line Length", value: this.s.markerLength, zero: true },
        { kind: "check", key: "extensions", label: "Show grid line extensions", value: this.s.extensions },
        { kind: "choice", key: "crop", label: "Crop Marks", value: this.s.crop, options: CROPS.map((c) => ({ value: c.value, label: c.label })) },
        { kind: "check", key: "block", label: "Show Title Block", value: this.showBlock },
        { kind: "number", key: "factor", label: "Title Block Scale Factor", value: this.block.factor, min: 0.1, max: 10 },
        { kind: "text", key: "project", label: "Project Name", value: this.block.project },
        { kind: "text", key: "sheetTitle", label: "Sheet Title", value: this.block.sheetTitle },
        { kind: "text", key: "sheetNumber", label: "Sheet Number", value: this.block.sheetNumber },
        { kind: "text", key: "drawnBy", label: "Drawn By", value: this.block.drawnBy },
        { kind: "text", key: "date", label: "Date", value: this.block.date },
        { kind: "text", key: "scale", label: "Scale (blank: the layer's)", value: this.block.scale },
      ],
      "A click places the border centred on it, or on the sheet's page with Sheet's Page (A1 on a design layer), its sizes on paper times the layer's scale. The sheet is the margins' outside edge (Outer Border) or the frame inside them (Inner Border); the frame is drawn the Border Line Weight. Show grids letters the vertical zones (no I or O) and numbers the horizontal ones in the margins, with marker lines between them out from the frame; 0 zones gives one about every 50 mm. Grid line extensions run the frame's lines out through the margins; crop marks are crosses on the sheet's corners, the outline its edge. The title block sits in the frame's bottom right corner: project, sheet title, drawn by, date, scale and sheet number. Hide border leaves only the title block. Title block layouts and styles, project, sheet, revision and issue data shared with Title Block Manager, fold marks, countersignatures, locking to the page centre and fills aren't kept.",
    );
    if (!v) return;
    this.size = ["custom", "page"].includes(v.choice("size")) ? v.choice("size") : (SHEET_SIZES.find((s) => s.id === v.choice("size"))?.id ?? this.size);
    this.custom = { width: v.num("width"), height: v.num("height") };
    this.portrait = v.choice("orientation") === "portrait";
    this.borderWeight = v.num("weight");
    this.showBlock = v.flag("block");
    this.s = {
      fit: v.choice("fit") === "inner" ? "inner" : "outer",
      margins: { left: v.num("left"), right: v.num("right"), top: v.num("top"), bottom: v.num("bottom") },
      across: Math.round(v.num("across")),
      down: Math.round(v.num("down")),
      lettersFrom: v.choice("letters") === "bottom" ? "bottom" : "top",
      numbersFrom: v.choice("numbers") === "right" ? "right" : "left",
      labelSize: v.num("labelSize"),
      markerLength: v.num("marker"),
      showGrids: v.flag("grids"),
      extensions: v.flag("extensions"),
      crop: pick(CROPS, v.choice("crop"), this.s.crop),
      hideBorder: v.flag("hide"),
    };
    this.block = {
      factor: v.num("factor"),
      project: v.choice("project"),
      sheetTitle: v.choice("sheetTitle"),
      sheetNumber: v.choice("sheetNumber"),
      drawnBy: v.choice("drawnBy"),
      date: v.choice("date"),
      scale: v.choice("scale"),
    };
  }

  hint(): string {
    return this.page() ? "Click to place it on the page" : "Click where the border's centre goes";
  }

  /** The active sheet's page, when the border is to be that size. A page lies centred on the sheet's origin. */
  private page(): { width: number; height: number } | null {
    return this.size === "page" ? (activeSheet()?.page ?? null) : null;
  }

  /** Where the border's centre goes for a click at `p`. */
  private centre(p: Pt): Pt {
    return this.page() ? { x: 0, y: 0 } : p;
  }

  move(p: PointerInfo): void {
    this.pointer = p.pos;
  }

  down(p: PointerInfo): void {
    if (p.detail > 1) return;
    const at = this.centre(p.pos);
    const parts = this.parts(at);
    if (typeof parts === "string") toast(parts, "info");
    else this.place(at);
  }

  /**
   * Places the block centred on `at`, copied from the Title Block Layout. The first block makes the layout:
   * its parts drawn at paper size, and on a sheet its project, sheet title and sheet number linked to the
   * sheet's data (titleBlockLayout.ts, textFields.ts). Later blocks are copies of it.
   */
  private place(at: Pt): void {
    const layer = store.activeLayerId;
    const k = layerScale(this.env);
    if (!layer || k === null) return;
    const r = attempt("Title Block Border", (s) =>
      s.batch(() => {
        let index = layoutIndex(s.doc);
        if (index === null) {
          const paper = this.build({ x: 0, y: 0 }, true);
          if (typeof paper === "string") throw new Error(paper);
          const ids = paper.parts.map((part) => addPart(s, layer, part));
          const onSheet = activeSheet();
          if (onSheet) linkDrawnBlock(s, layer, ids, paper.texts, sheetValues(onSheet.id));
          index = makeLayout(s, ids);
        }
        return placeTitleBlock(s, layer, index, at, k);
      }),
    );
    if (r) setSelection([r.value]);
  }

  cancel(): void {
    this.pointer = null;
  }

  /** Esc clears the border preview until the pointer moves again. */
  key(e: KeyboardEvent): boolean {
    if (e.key !== "Escape" || !this.pointer) return false;
    this.pointer = null;
    return true;
  }

  overlay(g: Painter): void {
    if (!this.pointer) return;
    const parts = this.parts(this.centre(this.pointer));
    if (typeof parts !== "string") preview(g, parts);
  }

  /** The border centred on `at`, or why it can't be placed. */
  private parts(at: Pt): Part[] | string {
    const built = this.build(at);
    return typeof built === "string" ? built : built.parts;
  }

  /** The border centred on `at` as parts, with its drawn texts and their points, or why it can't be placed. */
  private build(at: Pt, paper = false): { parts: Part[]; texts: { text: string; at: Pt }[] } | string {
    startBuildingWasm();
    const layerScaleNow = layerScale(this.env);
    if (layerScaleNow === null) return "Make a layer active to place a title block border.";
    // the layout is drawn at paper size; a placed block at the layer's scale
    const scale = paper ? 1 : layerScaleNow;
    const page = this.page();
    const sheet = page ?? (this.size === "custom" ? this.custom : SHEET_SIZES.find((s) => s.id === (this.size === "page" ? "a1" : this.size))!);
    // a page is the way up it is set
    const [w, h] = page ? [page.width, page.height] : this.portrait ? [Math.min(sheet.width, sheet.height), Math.max(sheet.width, sheet.height)] : [Math.max(sheet.width, sheet.height), Math.min(sheet.width, sheet.height)];
    // on a sheet, the block shows the sheet's data as it resolves (textFields.ts), not the typed values
    const onSheet = activeSheet();
    const values = onSheet ? sheetValues(onSheet.id) : null;
    const block = this.showBlock
      ? {
          ...this.block,
          scale: this.block.scale.trim() || `1:${layerScaleNow}`,
          ...(values ? { project: values[PROJECT], sheetTitle: values[TITLE], sheetNumber: values[NUMBER] } : {}),
        }
      : null;
    const plan = sheetBorder({ ...this.s, width: w, height: h, titleBlock: block });
    if (typeof plan === "string") return plan;
    const place = (pts: Pt[]): Pt[] => pts.map((p) => ({ x: at.x + p.x * scale, y: at.y + p.y * scale }));
    const texts = plan.texts.map((t) => ({ text: t.text, at: place([t.at])[0] }));
    const parts: Part[] = [
      ...plan.heavy.map((pts): Part => ({ shape: { kind: "polygon", points: place(pts), closed: true }, attrs: { fillPattern: 0, lineWeight: Math.round(this.borderWeight * MILS_PER_MM) } })),
      ...plan.outlines.map((pts): Part => ({ shape: { kind: "polygon", points: place(pts), closed: true }, attrs: { fillPattern: 0 } })),
      ...plan.lines.map((pts): Part => ({ kind: "polyline", points: place(pts), closed: false })),
      ...plan.texts.map((t, i): Part => ({ kind: "text", at: texts[i].at, text: t.text, height: t.height * scale, hAlign: t.justify === "left" ? H_LEFT : H_CENTRE, vAlign: V_CENTRE })),
    ];
    return { parts, texts };
  }
}

const PROJECT = "Project Data.Project Name";
const TITLE = "Sheet Data.Sheet Title";
const NUMBER = "Sheet Data.Sheet Number";

/** The active layer, when it is a sheet: the sheet a title block is drawn on. */
function activeSheet(): LayerInfo | null {
  const layer = store.session?.doc.layers().find((l) => l.id === store.activeLayerId);
  return layer?.kind === "sheet" ? layer : null;
}

/** The values a sheet's title block shows, by parameter: the project name, and the sheet's own title and number. */
function sheetValues(sheetId: string): Record<string, string> {
  const doc = store.session!.doc;
  return { [PROJECT]: resolve(PROJECT, doc, sheetId), [TITLE]: resolve(TITLE, doc, sheetId), [NUMBER]: resolve(NUMBER, doc, sheetId) };
}
