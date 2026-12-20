/// <reference types="vite/client" />
// The cut-out: picks the object at a point of a picture, and the parts of a person in it (hair,
// face, body skin, clothes, accessories), with Google's MediaPipe Tasks Vision running in the user's
// browser. No picture leaves the browser: the package's wasm and the two models come from this site
// (public/models/mediapipe/, the wasm through Vite). The models load on first use and are kept.
// maths.ts holds the pure maths; picture/segment.ts (features/agents) is the agent's side.

import binaryUrl from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";
import loaderUrl from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import type { ImageSegmenter, InteractiveSegmenterLegacy, MPMask } from "@mediapipe/tasks-vision";
import type { Mask, Raster } from "@rodeo.build/raster/types";
import { bilinear, modelSize, sumClasses, toMask } from "./maths.ts";

/** The parts of a person the selfie model tells apart. "person" is everything but the background. */
export type PersonPart = "hair" | "face" | "body" | "clothes" | "accessories" | "person";

/** The parts' names, for messages. */
export const PERSON_PARTS: readonly PersonPart[] = ["hair", "face", "body", "clothes", "accessories", "person"];

/** The selfie model's category ids (0 is background) for each part. */
const PART_CLASSES: Record<PersonPart, readonly number[]> = {
  hair: [1],
  body: [2],
  face: [3],
  clothes: [4],
  accessories: [5],
  person: [1, 2, 3, 4, 5],
};

/** The wasm files the package loads: its loader script and binary (the package does not export this type). */
interface WasmFileset {
  readonly wasmLoaderPath: string;
  readonly wasmBinaryPath: string;
}

type Vision = typeof import("@mediapipe/tasks-vision");

interface Models {
  readonly vision: Vision;
  readonly interactive: InteractiveSegmenterLegacy;
  readonly selfie: ImageSegmenter;
}

let loaded: Promise<Models> | null = null;

/** The loaded models, loading them the first time; a failure is reported and the next call tries again. */
function models(): Promise<Models> {
  if (!loaded) {
    loaded = load().catch((e: unknown) => {
      loaded = null;
      throw new Error(`the cut-out model could not load: ${reasonOf(e)}`);
    });
  }
  return loaded;
}

function reasonOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function load(): Promise<Models> {
  const vision = await import("@mediapipe/tasks-vision");
  const fileset: WasmFileset = { wasmLoaderPath: loaderUrl, wasmBinaryPath: binaryUrl };
  const base = import.meta.env.BASE_URL;
  const modelPath = (name: string): string => `${base}models/mediapipe/${name}`;
  // GPU first; if it cannot start on this machine, CPU.
  const withDelegate = async <T>(make: (delegate: "GPU" | "CPU") => Promise<T>): Promise<T> => {
    try {
      return await make("GPU");
    } catch {
      return make("CPU");
    }
  };
  const interactive = await withDelegate((delegate) =>
    vision.InteractiveSegmenterLegacy.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelPath("magic_touch.tflite"), delegate },
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    }),
  );
  const selfie = await withDelegate((delegate) =>
    vision.ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelPath("selfie_multiclass_256x256.tflite"), delegate },
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    }),
  );
  return { vision, interactive, selfie };
}

/** The picture as the models see it: scaled to the model size, over mid grey so clear pixels read as grey. */
function modelInput(r: Raster): { canvas: HTMLCanvasElement; w: number; h: number } {
  const { w, h } = modelSize(r.width, r.height);
  const full = document.createElement("canvas");
  full.width = r.width;
  full.height = r.height;
  const fc = full.getContext("2d");
  if (!fc) throw new Error("the cut-out model could not load: no 2D canvas");
  fc.putImageData(new ImageData(new Uint8ClampedArray(r.data), r.width, r.height), 0, 0);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const cc = canvas.getContext("2d");
  if (!cc) throw new Error("the cut-out model could not load: no 2D canvas");
  cc.fillStyle = "#808080";
  cc.fillRect(0, 0, w, h);
  cc.drawImage(full, 0, 0, w, h);
  return { canvas, w, h };
}

/** The picture's alpha, one byte per pixel. */
function alphaOf(r: Raster): Uint8ClampedArray {
  const n = r.width * r.height;
  const a = new Uint8ClampedArray(n);
  for (let p = 0; p < n; p++) a[p] = r.data[p * 4 + 3];
  return a;
}

/** A mask's values as 0–1 numbers, copied out (the model's buffers are reused). */
function valuesOf(m: MPMask): Float32Array {
  if (m.hasFloat32Array()) return Float32Array.from(m.getAsFloat32Array());
  const u = m.getAsUint8Array();
  const out = new Float32Array(u.length);
  for (let p = 0; p < u.length; p++) out[p] = u[p] / 255;
  return out;
}

/** The object at pixel (x, y) of the picture (and optional extra points on the same object, a scribble), as a 0–255 mask the size of the picture. */
export async function objectAt(r: Raster, x: number, y: number, more: readonly { x: number; y: number }[] = []): Promise<Mask> {
  const { interactive } = await models();
  const input = modelInput(r);
  // a tap is a keypoint; a tap plus more points is one scribble over the object
  const pts = [{ x, y }, ...more].map((p) => ({ x: (p.x + 0.5) / r.width, y: (p.y + 0.5) / r.height }));
  const roi = more.length === 0 ? { keypoint: pts[0] } : { scribble: pts };
  const res = interactive.segment(input.canvas, roi);
  const mp = res.confidenceMasks?.[res.confidenceMasks.length - 1];
  if (!mp) throw new Error("the cut-out model gave no object mask");
  const soft = bilinear(valuesOf(mp), mp.width, mp.height, r.width, r.height);
  return toMask(soft, r.width, r.height, alphaOf(r));
}

/** The parts of the person in the picture, as one 0–255 mask the size of the picture. */
export async function personParts(r: Raster, parts: readonly PersonPart[]): Promise<Mask> {
  if (parts.length === 0) throw new Error("no part named: choose from " + PERSON_PARTS.join(", "));
  for (const p of parts) {
    if (!PERSON_PARTS.includes(p)) throw new Error(`unknown part "${p}": choose from ${PERSON_PARTS.join(", ")}`);
  }
  const { selfie } = await models();
  const input = modelInput(r);
  const res = selfie.segment(input.canvas);
  const confidence = res.confidenceMasks;
  if (!confidence || confidence.length < 6) throw new Error("the cut-out model gave no part masks");
  const classes = confidence.map(valuesOf);
  const mw = confidence[0].width;
  const mh = confidence[0].height;
  const ids = [...new Set(parts.flatMap((p) => PART_CLASSES[p]))];
  const soft = bilinear(sumClasses(classes, ids), mw, mh, r.width, r.height);
  return toMask(soft, r.width, r.height, alphaOf(r));
}
