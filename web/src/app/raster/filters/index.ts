// Modify › Bitmap › Filter (Photoshop's Filter menu): Last Filter, then the families Blur, Distort,
// Noise, Pixelate, Render, Sharpen, Stylize and Other. Each row loads its family's maths the first
// time it runs; a row with a dialog goes through run.ts (its settings, live preview, OK and Cancel).

import type { Item, Row } from "../../menu.ts";
import { errorMessage, toast } from "../../toast.ts";
import { targetImage } from "../pixels.ts";
import { hasLastCommand, lastCommandTitle, rememberFilter, runDialog, runLastCommand, runNow, type CommandSpec } from "../run.ts";
import type { Raster } from "@rodeo.build/raster/types";

/** True when an image is selected: every filter needs one. */
function hasTarget(): boolean {
  return targetImage() !== null;
}

/** The step that makes a filter work, shown while its row is off. */
function noTarget(): string | null {
  return hasTarget() ? null : "Select an image first";
}

/** Runs a command, telling the user about a failure rather than leaving it unhandled. */
function start(work: Promise<unknown>): void {
  work.catch((err: unknown) => toast(errorMessage(err)));
}

/** A row for a filter with a dialog: `spec` picks its settings from the family once it is loaded. */
function dialog<M>(label: string, load: () => Promise<M>, spec: (m: M) => CommandSpec): Item {
  return {
    label,
    enabled: hasTarget,
    why: noTarget,
    run: () => start(load().then((m) => runDialog({ ...spec(m), filter: true }))),
  };
}

/** A row for a filter that runs at once: `fn` picks its maths from the family once it is loaded. */
function plain<M>(label: string, load: () => Promise<M>, fn: (m: M) => (src: Raster, dst: Raster) => void): Item {
  const title = label.replace(/…$/, "");
  return {
    label,
    enabled: hasTarget,
    why: noTarget,
    run: () =>
      start(
        load().then((m) => {
          const f = fn(m);
          const go = (src: Raster, dst: Raster) => f(src, dst);
          return runNow(title, go).then((done) => {
            if (done) rememberFilter(title, go);
          });
        }),
      ),
  };
}

/** Filter › Blur. */
function blurItems(): Row[] {
  const load = () => import("./blur.ts");
  return [
    plain("Average", load, (m) => m.averageFill),
    plain("Blur", load, (m) => m.blurSmall),
    plain("Blur More", load, (m) => m.blurMore),
    dialog("Box Blur…", load, (m) => m.boxBlurSpec),
    dialog("Gaussian Blur…", load, (m) => m.gaussianBlurSpec),
    dialog("Motion Blur…", load, (m) => m.motionBlurSpec),
    dialog("Radial Blur…", load, (m) => m.radialBlurSpec),
    dialog("Smart Blur…", load, (m) => m.smartBlurSpec),
    dialog("Surface Blur…", load, (m) => m.surfaceBlurSpec),
  ];
}

/** Filter › Distort. */
function distortItems(): Row[] {
  const load = () => import("./distort.ts");
  return [
    dialog("Pinch…", load, (m) => m.pinchSpec),
    dialog("Polar Coordinates…", load, (m) => m.polarSpec),
    dialog("Ripple…", load, (m) => m.rippleSpec),
    dialog("Spherize…", load, (m) => m.spherizeSpec),
    dialog("Twirl…", load, (m) => m.twirlSpec),
    dialog("Wave…", load, (m) => m.waveSpec),
    dialog("ZigZag…", load, (m) => m.zigzagSpec),
  ];
}

/** Filter › Noise. */
function noiseItems(): Row[] {
  const load = () => import("./noise.ts");
  return [
    dialog("Add Noise…", load, (m) => m.addNoiseSpec),
    plain("Despeckle", load, (m) => m.despeckle),
    dialog("Dust & Scratches…", load, (m) => m.dustSpec),
    dialog("Median…", load, (m) => m.medianSpec),
    dialog("Reduce Noise…", load, (m) => m.reduceNoiseSpec),
  ];
}

/** Filter › Pixelate. */
function pixelateItems(): Row[] {
  const load = () => import("./pixelate.ts");
  return [
    dialog("Color Halftone…", load, (m) => m.halftoneSpec),
    dialog("Crystallize…", load, (m) => m.crystallizeSpec),
    plain("Facet", load, (m) => m.facet),
    plain("Fragment", load, (m) => m.fragment),
    dialog("Mezzotint…", load, (m) => m.mezzotintSpec),
    dialog("Mosaic…", load, (m) => m.mosaicSpec),
    dialog("Pointillize…", load, (m) => m.pointillizeSpec),
  ];
}

/** Filter › Render. */
function renderItems(): Row[] {
  const load = () => import("./render.ts");
  return [
    plain("Clouds", load, (m) => m.clouds),
    plain("Difference Clouds", load, (m) => m.differenceClouds),
    dialog("Fibers…", load, (m) => m.fibersSpec),
    dialog("Lens Flare…", load, (m) => m.lensFlareSpec),
  ];
}

/** Filter › Sharpen. */
function sharpenItems(): Row[] {
  const load = () => import("./sharpen.ts");
  return [
    plain("Sharpen", load, (m) => m.sharpen),
    plain("Sharpen Edges", load, (m) => m.sharpenEdges),
    plain("Sharpen More", load, (m) => m.sharpenMore),
    dialog("Smart Sharpen…", load, (m) => m.smartSharpenSpec),
    dialog("Unsharp Mask…", load, (m) => m.unsharpSpec),
  ];
}

/** Filter › Stylize. */
function stylizeItems(): Row[] {
  const load = () => import("./stylize.ts");
  return [
    dialog("Diffuse…", load, (m) => m.diffuseSpec),
    dialog("Emboss…", load, (m) => m.embossSpec),
    plain("Find Edges", load, (m) => m.findEdges),
    dialog("Oil Paint…", load, (m) => m.oilPaintSpec),
    plain("Solarize", load, (m) => m.solarize),
    dialog("Tiles…", load, (m) => m.tilesSpec),
    dialog("Trace Contour…", load, (m) => m.traceContourSpec),
    dialog("Wind…", load, (m) => m.windSpec),
  ];
}

/** Filter › Other. */
function otherItems(): Row[] {
  const load = () => import("./other.ts");
  return [
    dialog("Custom…", load, (m) => m.customSpec),
    dialog("High Pass…", load, (m) => m.highPassSpec),
    dialog("Maximum…", load, (m) => m.maximumSpec),
    dialog("Minimum…", load, (m) => m.minimumSpec),
    dialog("Offset…", load, (m) => m.offsetSpec),
    plain("HSB/HSL", load, (m) => (src, dst) => m.hsbSpec.apply(src, dst, { input: "rgb-color", order: "hsb" }, null)),
  ];
}

/** The rows of Modify › Bitmap › Filter. */
export function FILTER_ROWS(): Row[] {
  const last = lastCommandTitle();
  return [
    {
      label: "Last Filter",
      enabled: () => hasTarget() && hasLastCommand(),
      why: () => (!hasTarget() ? "Select an image first" : hasLastCommand() ? null : "Run a filter first"),
      ...(last ? { tip: `Repeat ${last}` } : {}),
      run: () => start(runLastCommand()),
    },
    "-",
    { label: "Blur", items: blurItems() },
    { label: "Distort", items: distortItems() },
    { label: "Noise", items: noiseItems() },
    { label: "Pixelate", items: pixelateItems() },
    { label: "Render", items: renderItems() },
    { label: "Sharpen", items: sharpenItems() },
    { label: "Stylize", items: stylizeItems() },
    { label: "Other", items: otherItems() },
  ];
}
