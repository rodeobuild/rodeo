// Modify › Bitmap's layer commands, as Photoshop's Layer menu lists them: New Pixel Layer, Layer via
// Copy and Cut, Merge Down, Merge Visible, Flatten Image, Rasterize and Layer Properties…. The work is
// in layerOps.ts; the Layer Properties dialog (name, opacity, fill, blending) is here.

import { attempt } from "../commands.ts";
import { h } from "../dom.ts";
import type { Row } from "../menu.ts";
import { showDialog } from "../menubar.ts";
import { toast } from "../toast.ts";
import { store } from "../state.ts";
import { BLEND_MODES, type BlendMode } from "@rodeo.build/raster/blend";
import { fieldRow, numberBox, readNumber, selectBox } from "./imageForm.ts";
import { layerPropsOf, setLayerProps } from "./layerProps.ts";
import { flattenImage, layerViaCopy, mergeDown, mergeVisible, newPixelLayer, rasterize, selectedDrawn, visibleImages } from "./layerOps.ts";
import { layerImages, targetImage } from "./pixels.ts";

/** Layer Properties…: the target's name, opacity, fill and blending mode. */
async function layerProperties(): Promise<void> {
  const t = targetImage();
  const s = store.session;
  if (!t || !s) {
    toast("Select an image first.", "info");
    return;
  }
  const props = layerPropsOf(s.doc, t, NaN);
  const name = h("input", { cls: "menu-dialog-input", attrs: { type: "text", "aria-label": "Name" } });
  name.value = t.name ?? "";
  const opacity = numberBox(props.opacity, "Opacity");
  const fill = numberBox(props.fill, "Fill");
  const blend = selectBox(
    "Blend Mode",
    BLEND_MODES.map((m) => ({ id: m.id, label: m.label })),
    props.blend,
  );
  const ok = await showDialog<true>({
    cls: "rs-dialog",
    sense: "Bitmap",
    title: "Layer Properties",
    okLabel: "OK",
    body: [fieldRow("Name", name), fieldRow("Opacity", opacity), fieldRow("Fill", fill), fieldRow("Blend Mode", blend)],
    check: () => {
      if (!name.value.trim()) return { error: "Name the layer.", focus: name };
      const o = readNumber(opacity);
      const f = readNumber(fill);
      if (o === null || o < 0 || o > 100) return { error: "Opacity runs from 0 to 100%.", focus: opacity };
      if (f === null || f < 0 || f > 100) return { error: "Fill runs from 0 to 100%.", focus: fill };
      return { value: true };
    },
  });
  if (!ok) return;
  const o = Math.min(100, Math.max(0, readNumber(opacity) ?? 100));
  const f = Math.min(100, Math.max(0, readNumber(fill) ?? 100));
  const next = name.value.trim();
  attempt("Layer Properties", (ss) =>
    ss.batch(() => {
      if (next !== (t.name ?? "")) ss.setObjectName(t.id, next);
      setLayerProps(ss, [t.id], { opacity: o, fill: f, blend: blend.value as BlendMode });
    }),
  );
}

/** Whether the target can merge down, with the reason when it cannot. */
function mergeDownWhy(): string | null {
  const t = targetImage();
  if (!t) return "Select an image first";
  return layerImages()[0]?.id === t.id ? "There is no layer below to merge into" : null;
}

/** Modify › Bitmap's layer commands: New Pixel Layer, Layer via Copy and Cut, Merge, Flatten, Rasterize and Layer Properties…. */
export function LAYER_ROWS(): Row[] {
  const picture = (): boolean => layerImages().length > 0;
  const noPicture = (): string | null => (picture() ? null : "Open a picture first");
  const target = (): boolean => targetImage() !== null;
  const noTarget = (): string | null => (target() ? null : "Select an image first");
  return [
    { label: "New Pixel Layer", enabled: picture, why: noPicture, run: () => void newPixelLayer() },
    { label: "Layer via Copy", enabled: target, why: noTarget, run: () => void layerViaCopy(false) },
    { label: "Layer via Cut", enabled: target, why: noTarget, run: () => void layerViaCopy(true) },
    "-",
    { label: "Merge Down", enabled: () => mergeDownWhy() === null, why: mergeDownWhy, run: () => void mergeDown() },
    {
      label: "Merge Visible",
      enabled: () => visibleImages().length >= 2,
      why: () => (visibleImages().length >= 2 ? null : "Two or more visible images are needed"),
      run: () => void mergeVisible(),
    },
    { label: "Flatten Image", enabled: picture, why: noPicture, run: () => void flattenImage() },
    "-",
    {
      label: "Rasterize",
      enabled: () => selectedDrawn().length > 0,
      why: () => (selectedDrawn().length > 0 ? null : "Select objects to rasterize first"),
      run: () => void rasterize(),
    },
    { label: "Layer Properties…", enabled: target, why: noTarget, run: () => void layerProperties() },
  ];
}
