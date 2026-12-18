// Modify › Bitmap's image commands, as Photoshop's Image menu lists them: Image Size…, Canvas
// Size…, Image Rotation (with Arbitrary…, and the flips), Crop, Trim… and Reveal All. The dialogs
// are built here; the maths and the undo steps are in imageOps.ts and imageMath.ts.

import { showDialog } from "../menubar.ts";
import type { Row } from "../menu.ts";
import { background, foreground } from "./colors.ts";
import type { Extension, TrimBased, TrimSides } from "@rodeo.build/raster/imageMath";
import { anchorGrid, checkBox, checkRow, fieldRow, numberBox, readNumber, selectBox } from "./imageForm.ts";
import { canvasPixels, canvasSize, cropToSelection, imageSize, revealAll, trim, turnImages, type Turn } from "./imageOps.ts";
import { RESAMPLE_METHODS, type ResampleMethod } from "@rodeo.build/raster/resample";
import { layerImages } from "./pixels.ts";
import { pixelSelection } from "@rodeo.build/raster/selection";
import { toast } from "../toast.ts";

/** The picture's maximum side in pixels that a dialog accepts. */
const MAX_SIDE = 30000;

/** Whether the layer has a picture (the image commands need one). */
const hasPicture = (): boolean => layerImages().length > 0;
const needPicture = (): string | null => (hasPicture() ? null : "Open a picture first");

/** Image Size…: the picture's pixel size (or percent), its resolution and how it is resampled. */
async function imageSizeDialog(): Promise<void> {
  const cur = await canvasPixels();
  if (!cur) return;
  const W = cur.w;
  const H = cur.h;
  const P0 = cur.ppi;
  let px = { w: W, h: H };
  let ppi = P0;
  let ppiTouched = false;
  const units = selectBox("Units", [{ id: "px", label: "Pixels" }, { id: "%", label: "Percent" }], "px");
  const width = numberBox(W, "Width");
  const height = numberBox(H, "Height");
  const constrain = checkBox("Constrain Proportions", true);
  const res = numberBox(Math.round(P0), "Resolution");
  const resample = checkBox("Resample", true);
  const method = selectBox("Method", RESAMPLE_METHODS, "automatic");
  const show = (): void => {
    const pct = units.value === "%";
    width.value = pct ? ((px.w / W) * 100).toFixed(1) : String(Math.round(px.w));
    height.value = pct ? ((px.h / H) * 100).toFixed(1) : String(Math.round(px.h));
    res.value = String(Math.round(ppi));
  };
  const enable = (): void => {
    width.disabled = !resample.checked;
    height.disabled = !resample.checked;
    method.disabled = !resample.checked;
  };
  const fromBox = (box: HTMLInputElement, which: "w" | "h"): void => {
    const v = readNumber(box);
    if (v === null || v <= 0) return show();
    const pixels = units.value === "%" ? (v / 100) * (which === "w" ? W : H) : v;
    if (which === "w") {
      px.w = pixels;
      if (constrain.checked) px.h = (pixels / W) * H;
    } else {
      px.h = pixels;
      if (constrain.checked) px.w = (pixels / H) * W;
    }
    show();
  };
  width.addEventListener("change", () => fromBox(width, "w"));
  height.addEventListener("change", () => fromBox(height, "h"));
  units.addEventListener("change", show);
  res.addEventListener("change", () => {
    const v = readNumber(res);
    if (v === null || v <= 0) return show();
    ppi = v;
    ppiTouched = true;
    if (resample.checked) {
      px = { w: (W * v) / P0, h: (H * v) / P0 };
    }
    show();
  });
  resample.addEventListener("change", () => {
    enable();
    show();
  });
  enable();
  show();
  const ok = await showDialog<true>({
    cls: "rs-dialog",
    sense: "Bitmap",
    title: "Image Size",
    okLabel: "OK",
    body: [
      fieldRow("Width", width),
      fieldRow("Height", height),
      fieldRow("Units", units),
      checkRow("Constrain Proportions", constrain),
      fieldRow("Resolution", res),
      checkRow("Resample", resample),
      fieldRow("Method", method),
    ],
    check: () => {
      const w = Math.round(px.w);
      const hh = Math.round(px.h);
      if (resample.checked && (w < 1 || hh < 1 || w > MAX_SIDE || hh > MAX_SIDE)) return { error: `Pixels run from 1 to ${MAX_SIDE}.`, focus: width };
      return { value: true };
    },
  });
  if (!ok) return;
  const finalPpi = ppiTouched ? ppi : P0;
  await imageSize(Math.round(px.w), Math.round(px.h), finalPpi, resample.checked, method.value as ResampleMethod);
}

/** Canvas Size…: the canvas's pixel size from an anchor, with the extension colour for what it adds. */
async function canvasSizeDialog(): Promise<void> {
  const cur = await canvasPixels();
  if (!cur) return;
  const W = cur.w;
  const H = cur.h;
  let px = { w: W, h: H };
  const relative = checkBox("Relative", false);
  const units = selectBox("Units", [{ id: "px", label: "Pixels" }, { id: "%", label: "Percent" }], "px");
  const width = numberBox(W, "Width");
  const height = numberBox(H, "Height");
  const anchor = anchorGrid({ col: 1, row: 1 });
  const ext = selectBox(
    "Canvas extension color",
    [
      { id: "background", label: "Background" },
      { id: "foreground", label: "Foreground" },
      { id: "white", label: "White" },
      { id: "black", label: "Black" },
      { id: "gray", label: "Gray" },
      { id: "transparent", label: "Transparent" },
    ],
    "background",
  );
  const show = (): void => {
    const pct = units.value === "%";
    const sh = (v: number, base: number): string => {
      const shown = relative.checked ? v - base : v;
      return pct ? ((shown / base) * 100).toFixed(1) : String(Math.round(shown));
    };
    width.value = sh(px.w, W);
    height.value = sh(px.h, H);
  };
  const read = (box: HTMLInputElement, base: number): number | null => {
    const v = readNumber(box);
    if (v === null) return null;
    const pixels = units.value === "%" ? (v / 100) * base : v;
    return relative.checked ? base + pixels : pixels;
  };
  width.addEventListener("change", () => {
    const v = read(width, W);
    if (v !== null) px.w = v;
    show();
  });
  height.addEventListener("change", () => {
    const v = read(height, H);
    if (v !== null) px.h = v;
    show();
  });
  units.addEventListener("change", show);
  relative.addEventListener("change", () => {
    px = { w: W, h: H };
    show();
  });
  show();
  const ok = await showDialog<true>({
    cls: "rs-dialog",
    sense: "Bitmap",
    title: "Canvas Size",
    okLabel: "OK",
    body: [
      checkRow("Relative", relative),
      fieldRow("Width", width),
      fieldRow("Height", height),
      fieldRow("Units", units),
      fieldRow("Anchor", anchor.el),
      fieldRow("Canvas extension color", ext),
    ],
    check: () => {
      const w = Math.round(px.w);
      const hh = Math.round(px.h);
      if (w < 1 || hh < 1 || w > MAX_SIDE || hh > MAX_SIDE) return { error: `Pixels run from 1 to ${MAX_SIDE}.`, focus: width };
      return { value: true };
    },
  });
  if (!ok) return;
  await canvasSize(Math.round(px.w), Math.round(px.h), anchor.get(), ext.value as Extension, foreground(), background());
}

/** Image Rotation › Arbitrary…: an angle, clockwise or counter-clockwise, about the canvas's centre. */
async function arbitraryDialog(): Promise<void> {
  if (!hasPicture()) return toast("Open a picture first.", "info");
  const angle = numberBox(0, "Angle", 2);
  const dir = selectBox("Direction", [{ id: "cw", label: "°CW" }, { id: "ccw", label: "°CCW" }], "cw");
  const ok = await showDialog<true>({
    cls: "rs-dialog",
    sense: "Bitmap",
    title: "Arbitrary Rotation",
    okLabel: "OK",
    body: [fieldRow("Angle", angle), fieldRow("Direction", dir)],
    check: () => {
      const v = readNumber(angle);
      if (v === null || Math.abs(v) > 359.99) return { error: "The angle runs from −359.99 to 359.99.", focus: angle };
      return { value: true };
    },
  });
  if (!ok) return;
  const v = readNumber(angle) ?? 0;
  const deg = dir.value === "cw" ? -v : v;
  await turnImages("Image Rotation", { kind: "turn", deg }, "bicubic");
}

/** Trim…: which background to trim, and from which sides. */
async function trimDialog(): Promise<void> {
  if (!hasPicture()) return toast("Open a picture first.", "info");
  const based = selectBox(
    "Based On",
    [
      { id: "transparent", label: "Transparent Pixels" },
      { id: "topLeft", label: "Top Left Pixel Color" },
      { id: "bottomRight", label: "Bottom Right Pixel Color" },
    ],
    "transparent",
  );
  const top = checkBox("Trim Away Top", true);
  const bottom = checkBox("Trim Away Bottom", true);
  const left = checkBox("Trim Away Left", true);
  const right = checkBox("Trim Away Right", true);
  const ok = await showDialog<true>({
    cls: "rs-dialog",
    sense: "Bitmap",
    title: "Trim",
    okLabel: "OK",
    body: [fieldRow("Based On", based), checkRow("Trim Away Top", top), checkRow("Trim Away Bottom", bottom), checkRow("Trim Away Left", left), checkRow("Trim Away Right", right)],
    check: () => ({ value: true }),
  });
  if (!ok) return;
  const sides: TrimSides = { top: top.checked, bottom: bottom.checked, left: left.checked, right: right.checked };
  await trim(based.value as TrimBased, sides);
}

/** Image Rotation's turns and flips, as rows. */
function rotationRows(): Row[] {
  const turn = (label: string, t: Turn, method: ResampleMethod): Row => ({
    label,
    enabled: hasPicture,
    why: needPicture,
    run: () => void turnImages("Image Rotation", t, method),
  });
  return [
    turn("180°", { kind: "turn", deg: 180 }, "nearest"),
    turn("90° Clockwise", { kind: "turn", deg: -90 }, "nearest"),
    turn("90° Counter Clockwise", { kind: "turn", deg: 90 }, "nearest"),
    { label: "Arbitrary…", enabled: hasPicture, why: needPicture, run: () => void arbitraryDialog() },
    "-",
    { label: "Flip Canvas Horizontal", enabled: hasPicture, why: needPicture, run: () => void turnImages("Flip Canvas Horizontal", { kind: "flip", axis: "horizontal" }, "nearest") },
    { label: "Flip Canvas Vertical", enabled: hasPicture, why: needPicture, run: () => void turnImages("Flip Canvas Vertical", { kind: "flip", axis: "vertical" }, "nearest") },
  ];
}

/** Modify › Bitmap's image commands: Image Size…, Canvas Size…, Image Rotation, Crop, Trim… and Reveal All. */
export function IMAGE_ROWS(): Row[] {
  return [
    { label: "Image Size…", enabled: hasPicture, why: needPicture, run: () => void imageSizeDialog() },
    { label: "Canvas Size…", enabled: hasPicture, why: needPicture, run: () => void canvasSizeDialog() },
    { label: "Image Rotation", enabled: hasPicture, why: needPicture, items: rotationRows() },
    {
      label: "Crop",
      enabled: () => pixelSelection() !== null,
      why: () => (pixelSelection() ? null : "Make a pixel selection first"),
      run: () => void cropToSelection(),
    },
    { label: "Trim…", enabled: hasPicture, why: needPicture, run: () => void trimDialog() },
    { label: "Reveal All", enabled: hasPicture, why: needPicture, run: () => void revealAll() },
  ];
}

