// Photo textures for materials: a material with a `texture` (a LIBRARY photo) is read once from the
// library into a JPEG the drawing keeps as a texture named as the material, and put on the parts of
// building objects made of it (paint.ts's dressParts). Reading the photo needs a browser (canvas,
// fetch), so this file is not in the checks. When a building object is drawn before its photo is read,
// the object is drawn again once it is ready.

import { attempt } from "../../../app/commands.ts";
import { store } from "../../../app/state.ts";
import { errorMessage, toast } from "../../../app/toast.ts";
import type { ImageTextureSpec } from "@rodeo.build/vwx";
import { libraryUrl } from "../../render/library.ts";
import { buildingOf, drawBuilding, registerPartDresser } from "../engine.ts";
import type { Material } from "../materials.ts";
import { OVERALL } from "@rodeo.build/vwx";
import { materialOf } from "../materials.ts";
import { dressWall, registerWallDresser, wallTypeOf } from "../wallTypes.ts";
import { dressParts, preparedTexture, setPreparedTexture, textureIndex, wantsPhoto } from "./paint.ts";

/** the longest side a photo is kept at, pixels */
const MAX_SIDE = 1024;
const JPEG_QUALITY = 0.85;
/** the previews' sizes, pixels across */
const PREVIEWS = [256, 64] as const;

const inFlight = new Map<string, Promise<ImageTextureSpec>>();
const failed = new Set<string>();
/** the objects waiting for each material's photo, to be drawn again when it is ready */
const waiting = new Map<string, Set<string>>();

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

async function bytesOf(c: HTMLCanvasElement, type: "image/jpeg" | "image/png", quality?: number): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, type, quality));
  if (!blob) throw new Error("the photo could not be encoded");
  return new Uint8Array(await blob.arrayBuffer());
}

/** The photo of `m` as the drawing keeps it, read from the library the first time (kept after). */
export function prepareTexture(m: Material): Promise<ImageTextureSpec> {
  const done = preparedTexture(m.label);
  if (done) return Promise.resolve(done);
  const running = inFlight.get(m.label);
  if (running) return running;
  const work = (async (): Promise<ImageTextureSpec> => {
    if (!m.texture) throw new Error(`${m.label} has no photo`);
    const res = await fetch(libraryUrl(m.texture, "color"));
    if (!res.ok) throw new Error(`the photo of ${m.label} is missing (${res.status})`);
    const bitmap = await createImageBitmap(await res.blob());
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const full = canvas(width, height);
    full.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
    const image = await bytesOf(full, "image/jpeg", JPEG_QUALITY);
    // the average colour, from a 32 px copy
    const tiny = canvas(32, 32);
    const tctx = tiny.getContext("2d", { willReadFrequently: true })!;
    tctx.drawImage(full, 0, 0, 32, 32);
    const px = tctx.getImageData(0, 0, 32, 32).data;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < px.length; i += 4) {
      r += px[i];
      g += px[i + 1];
      b += px[i + 2];
    }
    const n = px.length / 4;
    // square previews, cropped from the middle of the photo
    const side = Math.min(bitmap.width, bitmap.height);
    const sx = (bitmap.width - side) / 2;
    const sy = (bitmap.height - side) / 2;
    const preview = async (px: number): Promise<Uint8Array> => {
      const c = canvas(px, px);
      c.getContext("2d")!.drawImage(bitmap, sx, sy, side, side, 0, 0, px, px);
      return bytesOf(c, "image/png");
    };
    const [large, small] = await Promise.all(PREVIEWS.map(preview));
    bitmap.close?.();
    const spec: ImageTextureSpec = {
      image,
      mime: "image/jpeg",
      width,
      height,
      size: m.textureSize ?? 1500,
      color: [Math.round(r / n), Math.round(g / n), Math.round(b / n)],
      previews: { large, small },
    };
    setPreparedTexture(m.label, spec);
    return spec;
  })();
  inFlight.set(m.label, work);
  work.finally(() => inFlight.delete(m.label)).catch(() => {});
  return work;
}

/** Reads `m`'s photo if that fails, says so once and gives false; true when it is ready. */
export async function ensurePrepared(m: Material): Promise<boolean> {
  if (preparedTexture(m.label)) return true;
  if (failed.has(m.label)) return false;
  try {
    await prepareTexture(m);
    return true;
  } catch (err) {
    failed.add(m.label);
    toast(`Couldn't load the photo of ${m.label}: ${errorMessage(err)}`);
    return false;
  }
}

/** Draws again the building objects that were waiting for `label`'s photo, as one follow-on step where the drawing allows it. */
function redrawWaiting(label: string): void {
  const ids = [...(waiting.get(label) ?? [])];
  waiting.delete(label);
  const s = store.session;
  if (!s || !ids.length) return;
  const live = ids.filter((id) => buildingOf(s, id));
  if (!live.length) return;
  if (typeof s.followOn === "function") {
    try {
      s.followOn(() => live.forEach((id) => drawBuilding(s, id)));
    } catch (err) {
      toast(errorMessage(err));
    }
  } else {
    attempt("Material Textures", (s2) => s2.batch(() => live.forEach((id) => drawBuilding(s2, id))));
  }
}

function waitFor(m: Material, id: string): void {
  if (failed.has(m.label)) return;
  let set = waiting.get(m.label);
  if (!set) waiting.set(m.label, (set = new Set()));
  const first = set.size === 0;
  set.add(id);
  if (!first) return;
  prepareTexture(m)
    .then(() => redrawWaiting(m.label))
    .catch(() => {
      failed.add(m.label);
      waiting.delete(m.label);
    });
}

/** the walls waiting for each material's photo, dressed again when it is ready */
const waitingWalls = new Map<string, Set<string>>();

/** Dresses again the walls that were waiting for `label`'s photo, as one follow-on step where the drawing allows it. */
function dressWaitingWalls(label: string): void {
  const ids = [...(waitingWalls.get(label) ?? [])];
  waitingWalls.delete(label);
  const s = store.session;
  if (!s || !ids.length) return;
  const live = ids.filter((id) => wallTypeOf(s, id));
  if (!live.length) return;
  if (typeof s.followOn === "function") {
    try {
      s.followOn(() => live.forEach((id) => dressWall(s, id)));
    } catch (err) {
      toast(errorMessage(err));
    }
  } else {
    attempt("Material Textures", (s2) => s2.batch(() => live.forEach((id) => dressWall(s2, id))));
  }
}

// A wall of a type takes each layer's photo on that layer, when Photo Textures is on. A wall drawn before
// the photo is read (the first wall of a material, unless AEC > Texture Building Materials read them all
// first) waits for it and is dressed again once it is ready.
registerWallDresser((s, id, groups, layers) => {
  layers.forEach((layer, i) => {
    const m = materialOf(layer.material);
    if (!wantsPhoto(m)) return;
    const spec = preparedTexture(m.label);
    if (!spec) {
      if (failed.has(m.label)) return;
      let set = waitingWalls.get(m.label);
      if (!set) waitingWalls.set(m.label, (set = new Set()));
      const first = set.size === 0;
      set.add(id);
      if (first)
        prepareTexture(m)
          .then(() => dressWaitingWalls(m.label))
          .catch(() => {
            failed.add(m.label);
            waitingWalls.delete(m.label);
          });
      return;
    }
    s.setObjectTexture(groups[i], OVERALL, { texture: textureIndex(s, m, spec) });
  });
});

// A building object drawn with a photo-less part set waits for its photo; drawn with it ready, it takes it.
registerPartDresser((s, id, meshes, parts) => dressParts(s, meshes, parts, (m) => waitFor(m, id)));
