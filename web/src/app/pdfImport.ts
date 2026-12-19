// File > Import PDF…: places one page of a PDF on the active layer as vector objects, as
// Vectorworks' Import PDF gives once its page is ungrouped. The page's line work and fills become
// lines and polygons (holes and all) in the drawing's nearest colours at their line weights, and
// its text becomes text objects, grouped and centred in the view at the page's paper size at the
// chosen scale, in one undo step. Its pictures come in as image objects beneath the line work, and a
// JPEG with transparency is composited here. The reading is in packages/pdf/src/read.ts; the pictures it can't
// place, gradients past their middle colour and clips that aren't rectangles are left out, as the summary says;
// its layers (optional content) become classes and its dashes line types. File > Import > Import Metafile…
// (emfImport.ts) places what it reads the same way.

import type { Attributes, EditSession, Pt, TextStyle } from "@rodeo.build/vwx";
import { dashesCache, type StyleMaker } from "@rodeo.build/dxf/read";
import { MAX_NESTED_SUBPATHS, openPdf, type PdfColor, type PdfFile, type PdfPage } from "@rodeo.build/pdf/read";
import { pageShapes, pdfHex, type PageShapes } from "../import/pdfPage.ts";
import { pageMapWorld, type PageMap } from "@rodeo.build/pdf/pageWorld";
import { gradientFills } from "@rodeo.build/pdf/pdfGradient";
import { attempt, setEditGroup, zoomToSelection } from "./commands.ts";
import { withWasm } from "./formatWasm.ts";
import { fileIn } from "./ext.ts";
import { h, nextPaint } from "./dom.ts";
import { lineTypePreviews } from "./lineTypeEditor.ts";
import { showDialog } from "./menubar.ts";
import type { Scene } from "./scene.ts";
import { layerInfo, store } from "./state.ts";
import { setLayerProps } from "./raster/layerProps.ts";
import { joinHoles } from "./surfaces.ts";
import { warmFormat } from "./formatWarm.ts";
import { errorMessage, toast } from "./toast.ts";
import "./pdfCMapFiles.ts";
import type { View } from "./view.ts";

/** "#rrggbb" for a PDF colour, as the page import and the underlays use it. */
export { pdfHex };

const MM_PER_POINT = 25.4 / 72;

/** True when there is a drawing and an active layer to import a `noun` ("PDF") into; otherwise says why. */
export function ready(noun = "PDF"): boolean {
  const s = store.session;
  if (!s) {
    toast(`Open a drawing before importing a ${noun}.`, "info");
    return false;
  }
  if (store.activeLayerId === null) {
    toast(`Choose a layer to import the ${noun} into.`, "info");
    return false;
  }
  if (!s.canAdd("polygon")) {
    toast(`This drawing has no polygon to copy settings from yet, so a ${noun} can't be imported into it.`, "info");
    return false;
  }
  return true;
}

/** File > Import PDF…: asks for a PDF file and imports a page of it; `imported` is told the file once it is read in. */
export function importPdfFile(scene: Scene, view: View, imported?: (file: File) => void): void {
  if (!ready()) return;
  const input = h("input", { attrs: { type: "file", accept: "application/pdf,.pdf" }, hidden: true });
  document.body.append(input);
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.remove();
    if (file) void importPdf(file, scene, view).then(() => imported?.(file));
  });
  input.addEventListener("cancel", () => input.remove());
  // pdf.wasm fetched and compiled while the user chooses (formatWarm.ts)
  void warmFormat("pdf");
  input.click();
}

/**
 * A PDF dropped on the window, or chosen: asks which page and at what scale, then imports it.
 * `answer`, when given, is used instead of asking (the Agents panel); what it leaves out is the
 * question's default.
 */
export async function importPdf(file: File, scene: Scene, view: View, answer?: Partial<PdfChoice>): Promise<void> {
  if (!ready()) return;
  let pdf: PdfFile;
  try {
    // the PDF's picture codecs and decryption run in pdf.wasm (its TypeScript when it does not start)
    await withWasm(import("@rodeo.build/pdf/wasm"), "pdf");
    pdf = await openPdf(new Uint8Array(await file.arrayBuffer()));
  } catch (err) {
    toast(`Could not read ${file.name}: ${errorMessage(err)}`);
    fileIn(file, file.name, errorMessage(err));
    return;
  }
  const scale = layerScale();
  const choice = answer
    ? answered(answer, pdf.pages, scale)
    : await askPage(pdf.pages, scale, "Import PDF", "The page is placed at its paper size at this scale, centred in the view, as a group, with its pictures. Its layers become classes.");
  if (!choice) return;
  let page: PdfPage;
  try {
    await nextPaint();
    page = await pdf.page(choice.page);
  } catch (err) {
    toast(`Could not read page ${choice.page + 1} of ${file.name}: ${errorMessage(err)}`);
    fileIn(file, file.name, `page ${choice.page + 1}: ${errorMessage(err)}`);
    return;
  }
  await place(page, choice, `page ${choice.page + 1} of ${file.name}`, "Import PDF", scene, view);
  fileIn(file, file.name);
}

/** The active design layer's scale, the scale a picture is placed at unless another is chosen. */
export function layerScale(): number {
  const layer = store.activeLayerId ? layerInfo(store.activeLayerId) : null;
  return layer?.kind === "design" && layer.scale > 0 ? layer.scale : 1;
}

export interface PdfChoice {
  /** 0-based */
  readonly page: number;
  readonly scale: number;
  readonly lines: boolean;
  readonly text: boolean;
}

/** An answer given in advance, checked as the dialog checks it; a bad one is said and refused. */
function answered(a: Partial<PdfChoice>, pages: number, scale: number): PdfChoice | null {
  const page = a.page ?? 0;
  if (!(Number.isInteger(page) && page >= 0 && page < pages)) {
    toast(`Page: the PDF has pages 1 to ${pages}.`);
    return null;
  }
  const s = a.scale ?? scale;
  if (!(Number.isFinite(s) && s > 0 && s <= 100000)) {
    toast("Scale: a positive number.");
    return null;
  }
  const lines = a.lines ?? true;
  const text = (a.text ?? true) && !!store.session?.canAdd("text");
  if (!lines && !text) {
    toast("Choose line work, text or both.");
    return null;
  }
  return { page, scale: s, lines, text };
}

/** The import dialog: the page (when there are several), the scale, and line work, text or both. */
export function askPage(pages: number, scale: number, title: string, note: string): Promise<PdfChoice | null> {
  const field = (label: string, control: HTMLElement, unit = ""): HTMLElement =>
    h(
      "label",
      { cls: "menu-dialog-field" },
      h("span", { cls: "menu-dialog-label", text: label }),
      control,
      unit ? h("span", { cls: "menu-dialog-unit", text: unit }) : null,
    );
  const check = (label: string): [HTMLElement, HTMLInputElement] => {
    const box = h("input", { attrs: { type: "checkbox" }, checked: true });
    return [h("label", { cls: "menu-dialog-check" }, box, h("span", { text: label })), box];
  };
  const page = h("input", { cls: "menu-dialog-input", value: "1", attrs: { type: "text", inputmode: "numeric", "aria-label": "Page" } });
  const ratio = h("input", { cls: "menu-dialog-input", value: String(scale), attrs: { type: "text", inputmode: "decimal", "aria-label": "Scale" } });
  const [linesRow, lines] = check("Line work and fills");
  const [textRow, text] = check("Text");
  if (!store.session?.canAdd("text")) {
    text.checked = false;
    text.disabled = true;
  }
  return showDialog<PdfChoice>({
    title,
    okLabel: "Import",
    body: [
      pages > 1 ? field("Page", page, `of ${pages}`) : null,
      field("Scale 1:", ratio),
      linesRow,
      textRow,
      h("p", { cls: "muted", text: note }),
    ].filter((n): n is HTMLElement => n !== null),
    check: () => {
      const n = Number(page.value.trim());
      if (!(Number.isInteger(n) && n >= 1 && n <= pages)) return { error: `Page: enter a page from 1 to ${pages}.`, focus: page };
      const s = Number(ratio.value.trim().replace(",", "."));
      if (!(Number.isFinite(s) && s > 0 && s <= 100000)) return { error: "Scale: enter a positive number.", focus: ratio };
      if (!lines.checked && !text.checked) return { error: "Choose line work, text or both.", focus: lines };
      return { value: { page: n - 1, scale: s, lines: lines.checked, text: text.checked } };
    },
  });
}

/** Most colours one placed page adds to the drawing's colour table; past it, its colours are rounded to fewer levels. */
export const MAX_PDF_COLORS = 4096;

/**
 * Colours ("#rrggbb") as they are, or, when there are more than `max` different ones (a page of gradient
 * bands), each channel rounded to steps of 2, 4, 8… levels until no more than `max` are left. Same order and length.
 */
export function colorBudget(colors: readonly string[], max: number): string[] {
  let out = [...colors];
  for (let step = 2; new Set(out).size > max && step <= 128; step *= 2) {
    out = colors.map((c) => "#" + [1, 3, 5].map((i) => Math.min(255, Math.round(parseInt(c.slice(i, i + 2), 16) / step) * step).toString(16).padStart(2, "0")).join(""));
  }
  return out;
}

/** The drawing's colour nearest each PDF colour (channels 0..1), by palette index. */
export function colorMatcher(): (c: PdfColor) => number {
  const doc = store.session?.doc;
  const palette = (doc?.colors() ?? [])
    .map((c) => {
      const n = /^#([0-9a-f]{6})/i.exec(c.css);
      return n ? { index: c.index, r: parseInt(n[1].slice(0, 2), 16), g: parseInt(n[1].slice(2, 4), 16), b: parseInt(n[1].slice(4, 6), 16) } : null;
    })
    .filter((c) => c !== null);
  const seen = new Map<string, number>();
  return (c) => {
    const r = Math.round(c.r * 255);
    const g = Math.round(c.g * 255);
    const b = Math.round(c.b * 255);
    const key = `${r},${g},${b}`;
    let best = seen.get(key);
    if (best === undefined) {
      let d = Infinity;
      best = 0;
      for (const p of palette) {
        const e = (p.r - r) ** 2 + (p.g - g) ** 2 + (p.b - b) ** 2;
        if (e < d) {
          d = e;
          best = p.index;
        }
      }
      seen.set(key, best);
    }
    return best;
  };
}

/** Twice a ring's signed area. */
function area2(pts: readonly Pt[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x - pts[i].x) * (pts[j].y + pts[i].y);
  return a;
}

function inside(p: Pt, ring: readonly Pt[]): boolean {
  let on = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) on = !on;
  }
  return on;
}

/**
 * A point inside a ring, off its outline: the middle of the first span a line across its middle height has inside it.
 * A ring's first corner can lie on an outline it shares (a band cut to the same clip as the shape holding it), so
 * nesting is tested from here instead. The first corner when the ring has no area.
 */
export function innerPoint(ring: readonly Pt[]): Pt {
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of ring) {
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  // a height a little off the middle, so the line passes no corner
  const y = y0 + (y1 - y0) * 0.4999;
  const xs: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
  }
  xs.sort((a, b) => a - b);
  return xs.length >= 2 && xs[1] > xs[0] ? { x: (xs[0] + xs[1]) / 2, y } : ring[0];
}

/** Filled rings as polygons: each outer ring with the holes directly inside it. */
export function fillShapes(rings: Pt[][]): { points: Pt[]; holes: boolean }[] {
  if (rings.length === 1 || rings.length > MAX_NESTED_SUBPATHS) return rings.map((points) => ({ points, holes: false }));
  const sized = rings.map((points) => ({ points, size: Math.abs(area2(points)), depth: 0, parent: -1 })).sort((a, b) => b.size - a.size);
  for (let i = 0; i < sized.length; i++) {
    // the smallest ring holding this one is the one checked last
    for (let j = i - 1; j >= 0; j--) {
      if (inside(innerPoint(sized[i].points), sized[j].points)) {
        sized[i].parent = j;
        sized[i].depth = sized[j].depth + 1;
        break;
      }
    }
  }
  const out: { points: Pt[]; holes: boolean }[] = [];
  sized.forEach((r, i) => {
    if (r.depth % 2 === 1) return;
    const holes = sized.filter((x) => x.parent === i && x.depth % 2 === 1).map((x) => x.points);
    out.push({ points: holes.length ? joinHoles(r.points, holes) : r.points, holes: holes.length > 0 });
  });
  return out;
}

/**
 * Places `page` on the active layer as `choice` says, grouped, in one undo step named `command`;
 * `source` names what was read in the summary ("page 2 of plan.pdf").
 */
export async function place(page: PdfPage, choice: PdfChoice, source: string, command: string, scene: Scene, view: View): Promise<void> {
  const layerId = store.activeLayerId;
  const session = store.session;
  if (!layerId || !session) return;
  const k = MM_PER_POINT * choice.scale;
  const ox = view.cx - (page.width * k) / 2;
  const oy = view.cy - (page.height * k) / 2;
  const map: PageMap = { kind: "offset", ox, oy, k };
  const placed = await pageShapes(page, {
    world: pageMapWorld(map),
    map,
    k,
    lines: choice.lines,
    text: choice.text && session.canAdd("text"),
    pictures: choice.lines && session.canAdd("image"),
    fillRings: fillShapes,
  });
  const left = Object.entries(placed.skipped).filter(([, n]) => n > 0);
  const leftOut = left.length ? `; left out ${left.map(([kind, n]) => `${n} ${kind}`).join(", ")}` : "";
  if (placed.shapes.length === 0) {
    toast(`Nothing to import in ${source}${leftOut}.`, "info");
    return;
  }
  // dashes in page points are paper points when the page is placed at the layer's scale
  const paperInchesPerPoint = choice.scale / layerScale() / 72;
  const r = attempt(command, (s) =>
    s.batch(() => {
      const classOf = pdfClasses(s);
      const ids = commitPage(s, layerId, placed, (layer) => (layer === undefined ? store.activeClassIndex : classOf(layer)), paperInchesPerPoint);
      return ids.length < 2 ? ids[0] : s.groupObjects(ids);
    }),
  );
  if (!r) return;
  setEditGroup(null, [r.value]);
  zoomToSelection(scene, view);
  const objects = placed.shapes.length - placed.pictures;
  const made = [
    objects > 0 ? `${objects} ${objects === 1 ? "object" : "objects"}` : "",
    placed.pictures > 0 ? `${placed.pictures} ${placed.pictures === 1 ? "picture" : "pictures"}` : "",
  ].filter((s) => s !== "");
  const inLayers = page.layers.length > 0 ? ` in ${page.layers.length} ${page.layers.length === 1 ? "layer" : "layers"}` : "";
  const notes = page.notes.length > 0 ? ` ${page.notes.join(" ")}` : "";
  toast(`Imported ${source}: ${made.join(" and ")}${inLayers}${leftOut}.${notes}`, "info");
}

/**
 * Puts a placed page's shapes into the drawing as one add: each on the class `classFor` gives its PDF layer
 * (undefined when it has none), with its colours added to the drawing's colour table, its gradients, texts'
 * faces and see-through opacities set. Returns the objects' ids in the shapes' order.
 */
export function commitPage(s: EditSession, layerId: string, page: PageShapes, classFor: (layer: string | undefined) => number, paperInchesPerPoint: number): string[] {
  const classes = page.layers.map((l) => classFor(l));
  const styleOf = pdfLineStyles(s, paperInchesPerPoint);
  styleOf.prime(page.dashes.flatMap((d) => (d ? [d] : [])));
  // the page's colours exactly, added to the drawing's colour table as Vectorworks adds an imported colour
  const coarse = colorBudget(page.colors, MAX_PDF_COLORS);
  const unique = [...new Set(coarse)];
  const added = s.addColors(unique);
  const index = coarse.map((c) => added[unique.indexOf(c)]);
  const looks = page.attrs.map((a, i) => {
    if (!a) return a;
    const d = page.dashes[i];
    const c: Partial<Attributes> = { ...a };
    if (c.penFore !== undefined) c.penFore = index[c.penFore];
    if (c.fillFore !== undefined) c.fillFore = index[c.fillFore];
    if (c.fillBack !== undefined) c.fillBack = index[c.fillBack];
    return d ? { ...c, lineStyle: styleOf(d) } : c;
  });
  const ids = s.addObjects(layerId, page.shapes, classes, looks);
  gradientFills(s, ids, page.grads);
  textFaces(s, ids, page.faces);
  for (const pct of new Set(page.seeThrough.values())) setLayerProps(s, [...page.seeThrough].filter(([, v]) => v === pct).map(([k]) => ids[k]), { opacity: pct });
  return ids;
}

/**
 * Gives the placed texts their face, bold and italic (`faces` by place in the shapes, `ids` the objects made from
 * them), texts alike in one step. A face the font list lacks is added to it; a drawing with no font list keeps
 * its texts' font and still takes bold and italic.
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
 * The class each PDF layer (optional content group) goes on: a class of the same name, reused when
 * the drawing has one, otherwise made. A name a layer, symbol or line type already holds keeps the
 * active class.
 */
function pdfClasses(s: EditSession): (layer: string) => number {
  const made = new Map<string, number>();
  return (layer) => {
    const known = made.get(layer);
    if (known !== undefined) return known;
    let index = s.doc.classes().find((c) => c.name.toLowerCase() === layer.toLowerCase())?.index;
    if (index === undefined) {
      try {
        index = s.createClass(layer);
      } catch {
        index = store.activeClassIndex;
      }
    }
    made.set(layer, index);
    return index;
  };
}

/**
 * The line style a PDF dash pattern (points, dash positive and gap negative) draws with: one of the
 * drawing's line types with the same dashes on paper, or a new one named after the pattern (from Rodeo's
 * own template in a drawing that has none).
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
    const types = s.doc.lineTypes();
    const same = types.find((t) => t.dashes.length === dashes.length && t.dashes.every((v, i) => Math.abs(v - dashes[i]) <= 1e-6 * Math.max(1, v)));
    let style = same?.style ?? 2;
    if (!same) {
      const base = `PDF dash ${pattern.map((d) => Math.round(Math.abs(d) * 100) / 100).join(" ")}`;
      const taken = (n: string): boolean =>
        s.doc.classes().some((c) => c.name === n) || s.doc.layers().some((l) => l.name === n) || s.doc.resources().some((r) => r.name === n);
      const name = [base, ...[2, 3, 4, 5, 6, 7, 8, 9].map((k) => `${base} ${k}`)].find((n) => !taken(n));
      try {
        if (name) style = -s.createLineType(name, dashes, lineTypePreviews(s.doc, dashes));
      } catch {
        // a line type that cannot be made draws solid
      }
    }
    made.set(key, style);
    return style;
  };
  return Object.assign(styleOf, { prime: (patterns: readonly (readonly number[])[]) => dashesOf.prime(patterns) });
}
