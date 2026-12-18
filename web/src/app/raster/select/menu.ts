// Modify › Bitmap › Pixel Selection (All, Deselect, Reselect, Inverse, Subject, Color Range…, Modify ›,
// Grow, Similar, Load and Save Selection…) and Fill…, Stroke… and Clear. The rows run the maths in
// ops.ts and the saved selections in saved.ts; the commands with a dialog go through run.ts, which
// is loaded only when a row needs it. The Pixel Selection tool calls selectSubject and clearPixels too.

import type { BBox } from "@rodeo.build/vwx";
import { h } from "../../dom.ts";
import type { Row } from "../../menu.ts";
import { showDialog } from "../../menubar.ts";
import { errorMessage, toast } from "../../toast.ts";
import { BLEND_MODES } from "@rodeo.build/raster/blend";
import { background, foreground } from "../colors.ts";
import { imageBox, layerImages, readRaster, targetImage } from "../pixels.ts";
import { canReselect, pixelSelection, reselect, setPixelSelection, type PixelSelection } from "@rodeo.build/raster/selection";
import { savedSelection, savedSelectionNames, saveSelection, nextAlphaName } from "./saved.ts";
import {
  band,
  border,
  colorRange,
  combine,
  contentAware,
  contract,
  expand,
  feather,
  grow,
  invert,
  objectMask,
  RANGE_KINDS,
  sampleOnGrid,
  similar,
  smooth,
  solidFill,
  type SelOp,
} from "@rodeo.build/raster/select/ops";
import { hexOf, newMask, rgbOf, type Mask, type Raster, type Rgb } from "@rodeo.build/raster/types";

/** The target image and its pixels, or null (having said so). */
async function targetPixels(): Promise<{ readonly box: BBox; readonly src: Raster } | null> {
  const obj = targetImage();
  if (!obj) {
    toast("Select an image first.", "info");
    return null;
  }
  try {
    return { box: imageBox(obj), src: await readRaster(obj) };
  } catch (err) {
    toast(errorMessage(err));
    return null;
  }
}

/** The picture the selection lies on: the target, or a picture on the layer with the same box and pixel size. */
async function gridImage(sel: PixelSelection): Promise<{ readonly box: BBox; readonly src: Raster } | null> {
  const same = (b: BBox): boolean => Math.abs(b.x0 - sel.box.x0) < 1e-6 && Math.abs(b.x1 - sel.box.x1) < 1e-6 && Math.abs(b.y0 - sel.box.y0) < 1e-6 && Math.abs(b.y1 - sel.box.y1) < 1e-6;
  const objs = [targetImage(), ...layerImages()];
  for (const obj of objs) {
    if (!obj || !same(imageBox(obj))) continue;
    try {
      const src = await readRaster(obj);
      if (src.width === sel.mask.width && src.height === sel.mask.height) return { box: sel.box, src };
    } catch {
      // try the next picture
    }
  }
  toast("Select the image the selection is on first.", "info");
  return null;
}

/** Wand Tolerance, as the Pixel Selection tool keeps it (32 when none is kept). */
function wandTolerance(): number {
  try {
    const v = JSON.parse(localStorage.getItem("openvwx.pxselect.wand") ?? "null") as { tolerance?: unknown } | null;
    const t = Number(v?.tolerance);
    return Number.isFinite(t) ? Math.min(255, Math.max(0, t)) : 32;
  } catch {
    return 32;
  }
}

const hasImage = (): boolean => targetImage() !== null;
const whyImage = (): string | null => (targetImage() ? null : "Select an image first");
const hasSel = (): boolean => pixelSelection() !== null;
const whySel = (): string | null => (pixelSelection() ? null : "Make a selection first");

/** Select › All: the whole target picture. */
export async function selectAll(): Promise<void> {
  const t = await targetPixels();
  if (!t) return;
  setPixelSelection({ box: t.box, mask: newMask(t.src.width, t.src.height, 255) });
}

/** Select › Subject: the main object of the picture, which replaces the selection. */
export async function selectSubject(): Promise<void> {
  const t = await targetPixels();
  if (!t) return;
  setPixelSelection({ box: t.box, mask: objectMask(t.src, null) });
}

/** Delete and Clear: the selected pixels of the target become clear (the whole picture with no selection). */
export async function clearPixels(): Promise<void> {
  const R = await import("../run.ts");
  await R.runNow("Clear", (_src, dst) => dst.data.fill(0));
}

/** A number in a small dialog, from `min` to `max`; null when cancelled. */
function numberDialog(title: string, label: string, value: number, min: number, max: number, unit: string): Promise<number | null> {
  const input = h("input", { cls: "menu-dialog-input", attrs: { type: "text", inputmode: "decimal", "aria-label": label } });
  input.value = String(value);
  return showDialog<number>({
    title,
    sense: "Bitmap",
    okLabel: "OK",
    body: [h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: label }), input, h("span", { cls: "menu-dialog-unit", text: unit }))],
    check: () => {
      const n = Number.parseFloat(input.value);
      if (!Number.isFinite(n) || n < min || n > max) return { error: `Enter a number from ${min} to ${max}.`, focus: input };
      return { value: Math.round(n) };
    },
  });
}

/** A Select › Modify change: asks for its number, then changes the selection on its own grid. */
async function modify(title: string, label: string, def: number, min: number, max: number, change: (m: Mask, v: number) => Mask): Promise<void> {
  const sel = pixelSelection();
  if (!sel) return;
  const v = await numberDialog(title, label, def, min, max, "px");
  if (v === null) return;
  const cur = pixelSelection();
  if (!cur) return;
  setPixelSelection({ box: cur.box, mask: change(cur.mask, v) });
}

/** Select › Grow and Similar: the selection widened by the colours it holds, joined to it (Grow) or anywhere (Similar). */
async function spread(similarTo: boolean): Promise<void> {
  const sel = pixelSelection();
  if (!sel) return;
  const img = await gridImage(sel);
  if (!img) return;
  const tol = wandTolerance();
  const mask = similarTo ? similar(img.src, sel.mask, tol) : grow(img.src, sel.mask, tol);
  setPixelSelection({ box: img.box, mask });
}

/** Select › Inverse: what was not selected is, and what was is not (all, when there was none). */
async function inverse(): Promise<void> {
  const sel = pixelSelection();
  if (sel) {
    setPixelSelection({ box: sel.box, mask: invert(sel.mask) });
    return;
  }
  await selectAll();
}

/** Select › Color Range…: a dialog with the range, its fuzziness and a preview; OK selects it. */
let rangeLast = { kind: "sampled", fuzz: 40, invert: false };

async function colorRangeDialog(): Promise<void> {
  const t = await targetPixels();
  if (!t) return;
  const sample: Rgb = foreground();
  const step = Math.max(1, Math.ceil(Math.max(t.src.width, t.src.height) / 200));
  const sw = Math.ceil(t.src.width / step);
  const sh = Math.ceil(t.src.height / step);
  const small: Raster = { width: sw, height: sh, data: new Uint8ClampedArray(sw * sh * 4) };
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const from = ((y * step) * t.src.width + x * step) * 4;
      small.data.set(t.src.data.subarray(from, from + 4), (y * sw + x) * 4);
    }
  }
  const kind = h("select", { cls: "menu-dialog-input", attrs: { "aria-label": "Select" } });
  for (const k of RANGE_KINDS) kind.append(h("option", { text: k.label, attrs: { value: k.id } }));
  kind.value = rangeLast.kind;
  const range = h("input", { cls: "rs-range", attrs: { type: "range", min: "0", max: "200", step: "1", "aria-label": "Fuzziness" } });
  range.value = String(rangeLast.fuzz);
  const fuzzBox = h("input", { cls: "menu-dialog-input rs-number", attrs: { type: "text", inputmode: "numeric", "aria-label": "Fuzziness" } });
  fuzzBox.value = String(rangeLast.fuzz);
  const inv = h("input", { attrs: { type: "checkbox", "aria-label": "Invert" } });
  inv.checked = rangeLast.invert;
  const canvas = h("canvas", { cls: "rs-range-preview", attrs: { width: String(sw), height: String(sh), "aria-label": "Preview" } });
  const ctx = canvas.getContext("2d");
  const fuzzNow = (): number => Math.min(200, Math.max(0, Math.round(Number(fuzzBox.value) || 0)));
  const paint = (): void => {
    if (!ctx) return;
    let m = colorRange(small, kind.value, fuzzNow(), sample);
    if (inv.checked) m = invert(m);
    const rgba = new Uint8ClampedArray(sw * sh * 4);
    for (let p = 0; p < sw * sh; p++) rgba.set([m.data[p], m.data[p], m.data[p], 255], p * 4);
    ctx.putImageData(new ImageData(rgba, sw, sh), 0, 0);
  };
  kind.addEventListener("change", paint);
  inv.addEventListener("change", paint);
  range.addEventListener("input", () => {
    fuzzBox.value = range.value;
    paint();
  });
  fuzzBox.addEventListener("change", () => {
    range.value = String(fuzzNow());
    paint();
  });
  paint();
  const ok = await showDialog<true>({
    title: "Color Range",
    okLabel: "OK",
    cls: "rs-dialog",
    sense: "Bitmap",
    body: [
      h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Select" }), kind),
      h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Fuzziness" }), range, fuzzBox),
      h("label", { cls: "menu-dialog-check" }, inv, "Invert"),
      canvas,
    ],
    check: () => ({ value: true }),
  });
  if (!ok) return;
  rangeLast = { kind: kind.value, fuzz: fuzzNow(), invert: inv.checked };
  let m = colorRange(t.src, kind.value, fuzzNow(), sample);
  if (inv.checked) m = invert(m);
  setPixelSelection({ box: t.box, mask: m });
}

/** Select › Save Selection…: the selection kept under a name (Alpha 1, Alpha 2… by default). */
async function saveDialog(): Promise<void> {
  if (!pixelSelection()) return;
  const input = h("input", { cls: "menu-dialog-input", attrs: { type: "text", "aria-label": "Name" } });
  input.value = nextAlphaName();
  const name = await showDialog<string>({
    title: "Save Selection",
    sense: "Bitmap",
    okLabel: "OK",
    body: [h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Name" }), input)],
    check: () => {
      const v = input.value.trim();
      if (!v) return { error: "Enter a name.", focus: input };
      return { value: v };
    },
  });
  const cur = pixelSelection();
  if (name === null || !cur) return;
  saveSelection(name, cur);
}

/** Select › Load Selection…: a saved selection by name, inverted or not, combined with the selection by the chosen operation. */
async function loadDialog(): Promise<void> {
  const names = savedSelectionNames();
  if (names.length === 0) {
    toast("No saved selections yet.", "info");
    return;
  }
  const channel = h("select", { cls: "menu-dialog-input", attrs: { "aria-label": "Channel" } });
  for (const n of names) channel.append(h("option", { text: n, attrs: { value: n } }));
  const invBox = h("input", { attrs: { type: "checkbox", "aria-label": "Invert" } });
  const opSel = h("select", { cls: "menu-dialog-input", attrs: { "aria-label": "Operation" } });
  for (const o of OPS) opSel.append(h("option", { text: o.label, attrs: { value: o.id } }));
  opSel.value = "new";
  const ok = await showDialog<true>({
    title: "Load Selection",
    sense: "Bitmap",
    okLabel: "OK",
    body: [
      h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Channel" }), channel),
      h("label", { cls: "menu-dialog-check" }, invBox, "Invert"),
      h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Operation" }), opSel),
    ],
    check: () => ({ value: true }),
  });
  if (!ok) return;
  const saved = savedSelection(channel.value);
  if (!saved) return;
  const base = pixelSelection();
  const box = base ? base.box : saved.box;
  const w = base ? base.mask.width : saved.mask.width;
  const hgt = base ? base.mask.height : saved.mask.height;
  let shape = sampleOnGrid(saved, box, w, hgt);
  if (invBox.checked) shape = invert(shape);
  setPixelSelection({ box, mask: combine(opSel.value as SelOp, base ? base.mask : null, shape) });
}

const OPS: readonly { readonly id: SelOp; readonly label: string }[] = [
  { id: "new", label: "New Selection" },
  { id: "add", label: "Add to Selection" },
  { id: "subtract", label: "Subtract from Selection" },
  { id: "intersect", label: "Intersect with Selection" },
];

/** Modify › Bitmap › Pixel Selection: the rows of Select, Modify and the saved selections. */
export function SELECT_ROWS(): Row[] {
  return [
    { label: "All", enabled: hasImage, why: whyImage, run: () => void selectAll() },
    { label: "Deselect", enabled: hasSel, why: whySel, run: () => setPixelSelection(null) },
    { label: "Reselect", enabled: canReselect, why: () => (canReselect() ? null : "Nothing to reselect"), run: () => void reselect() },
    { label: "Inverse", enabled: () => hasImage() || hasSel(), why: () => whyImage(), run: () => void inverse() },
    "-",
    { label: "Subject", enabled: hasImage, why: whyImage, run: () => void selectSubject() },
    { label: "Color Range…", enabled: hasImage, why: whyImage, run: () => void colorRangeDialog() },
    "-",
    {
      label: "Modify",
      items: [
        { label: "Border…", enabled: hasSel, why: whySel, run: () => void modify("Border Selection", "Width", 10, 1, 1000, (m, v) => border(m, v)) },
        { label: "Smooth…", enabled: hasSel, why: whySel, run: () => void modify("Smooth Selection", "Sample Radius", 4, 1, 100, (m, v) => smooth(m, v)) },
        { label: "Expand…", enabled: hasSel, why: whySel, run: () => void modify("Expand Selection", "Expand By", 4, 1, 1000, (m, v) => expand(m, v)) },
        { label: "Contract…", enabled: hasSel, why: whySel, run: () => void modify("Contract Selection", "Contract By", 4, 1, 1000, (m, v) => contract(m, v)) },
        { label: "Feather…", enabled: hasSel, why: whySel, run: () => void modify("Feather Selection", "Feather Radius", 10, 1, 1000, (m, v) => feather(m, v)) },
      ],
    },
    { label: "Grow", enabled: hasSel, why: whySel, run: () => void spread(false) },
    { label: "Similar", enabled: hasSel, why: whySel, run: () => void spread(true) },
    "-",
    { label: "Load Selection…", run: () => void loadDialog() },
    { label: "Save Selection…", enabled: hasSel, why: whySel, run: () => void saveDialog() },
  ];
}

/** The colour a Fill or Stroke of the named colour uses. */
function colourNamed(name: string): Rgb {
  if (name === "bg") return background();
  if (name === "black") return { r: 0, g: 0, b: 0 };
  if (name === "gray") return { r: 128, g: 128, b: 128 };
  if (name === "white") return { r: 255, g: 255, b: 255 };
  return foreground();
}

const BLENDS = BLEND_MODES.map((b) => ({ id: b.id, label: b.label }));

/** Fill…: the foreground, background, a plain colour or Content-Aware, into the selection. */
async function fillDialog(): Promise<void> {
  const R = await import("../run.ts");
  await R.runDialog({
    title: "Fill",
    remember: "fill",
    ownsSelection: true,
    params: [
      {
        kind: "choice",
        id: "contents",
        label: "Contents",
        value: "fg",
        options: [
          { id: "fg", label: "Foreground Color" },
          { id: "bg", label: "Background Color" },
          { id: "black", label: "Black" },
          { id: "gray", label: "50% Gray" },
          { id: "white", label: "White" },
          { id: "aware", label: "Content-Aware" },
        ],
      },
      { kind: "choice", id: "mode", label: "Mode", value: "normal", options: BLENDS },
      { kind: "slider", id: "opacity", label: "Opacity", min: 0, max: 100, value: 100, unit: "%" },
      { kind: "check", id: "keep", label: "Preserve Transparency", value: false },
    ],
    apply: (src, dst, v, mask) => {
      const contents = String(v.contents);
      if (contents === "aware") {
        dst.data.set(contentAware(src, mask).data);
      } else {
        const mode = BLEND_MODES.find((b) => b.id === v.mode)?.id ?? "normal";
        solidFill(src, dst, mask, colourNamed(contents), Number(v.opacity) / 100, mode, v.keep === true);
      }
      R.keepUnselected(src, dst, mask);
    },
  });
}

/** Stroke…: a line of a colour along the selection's edge, inside, centred or outside it. */
async function strokeDialog(): Promise<void> {
  const R = await import("../run.ts");
  await R.runDialog({
    title: "Stroke",
    remember: "stroke",
    ownsSelection: true,
    params: [
      { kind: "slider", id: "width", label: "Width", min: 1, max: 250, value: 1, unit: "px" },
      { kind: "color", id: "color", label: "Color", value: hexOf(foreground()) },
      {
        kind: "choice",
        id: "location",
        label: "Location",
        value: "center",
        options: [
          { id: "inside", label: "Inside" },
          { id: "center", label: "Center" },
          { id: "outside", label: "Outside" },
        ],
      },
      { kind: "choice", id: "mode", label: "Mode", value: "normal", options: BLENDS },
      { kind: "slider", id: "opacity", label: "Opacity", min: 0, max: 100, value: 100, unit: "%" },
    ],
    apply: (src, dst, v, mask) => {
      if (!mask) return;
      const where = String(v.location) as "inside" | "center" | "outside";
      const edge = band(mask, Number(v.width), where);
      const mode = BLEND_MODES.find((b) => b.id === v.mode)?.id ?? "normal";
      const colour = rgbOf(String(v.color));
      solidFill(src, dst, edge, colour, Number(v.opacity) / 100, mode, false);
    },
  });
}

/** Fill…, Stroke… and Clear: the pixel edits of the selection. */
export function PIXEL_EDIT_ROWS(): Row[] {
  return [
    { label: "Fill…", enabled: hasImage, why: whyImage, run: () => void fillDialog() },
    { label: "Stroke…", enabled: hasImage, why: whyImage, run: () => void strokeDialog() },
    { label: "Clear", enabled: hasImage, why: whyImage, run: () => void clearPixels() },
  ];
}
