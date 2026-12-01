// The 3D Material tools' shared state: the material loaded by the Eyedropper (its texture, by the
// drawing's name index, or None or By Class), which mode the tool is in (pick or drop), and the
// steps both the plan and the 3D view share: picking an object's texture and dropping it on one.
// Each drop is one undo step, "3D Material Drop". The tool is materialTool.ts; the 3D view's clicks
// are material3d.ts.

import { OVERALL, TEXTURE_BY_CLASS, TEXTURE_NONE } from "../../core/index.ts";
import { attempt } from "../commands.ts";
import { store } from "../state.ts";
import { toast } from "../toast.ts";

/** A material loaded from an object: the texture's name index (TEXTURE_NONE, TEXTURE_BY_CLASS or a texture's index), with its name. */
export interface Loaded {
  readonly texture: number;
  readonly name: string;
}

export type MaterialMode = "pick" | "drop";

let loaded: Loaded | null = null;
let mode: MaterialMode = "pick";

/** The material loaded now, or null. */
export function loadedMaterial(): Loaded | null {
  return loaded;
}

/** Loads `m` (null: nothing loaded). */
export function setLoaded(m: Loaded | null): void {
  loaded = m;
}

/** The tool's mode: Eyedropper (pick) or Drop. */
export function materialMode(): MaterialMode {
  return mode;
}

/** Chooses the mode and tells the mode bar. */
export function setMaterialMode(m: MaterialMode): void {
  mode = m;
  store.emit("modes");
}

/** The name of texture `index` in the drawing (None and By Class have names of their own). */
export function textureName(index: number): string {
  if (index === TEXTURE_NONE) return "None";
  if (index === TEXTURE_BY_CLASS) return "By Class";
  const res = store.session?.doc.resources().find((r) => r.kind === "texture" && r.index === index);
  return res?.name ?? `Texture ${index}`;
}

/** The part a click on a face of object `id` drops on or picks from: the face's own part when the object holds it, else the whole object's (Overall). */
export function partOfFace(id: string, normal: readonly number[] | null): number {
  const doc = store.session?.doc;
  if (!doc) return OVERALL;
  const parts = doc.objectTextures(id) ?? [];
  if (!normal || normal.length !== 3) return OVERALL;
  const own = doc.texturePartOfFace(id, [normal[0], normal[1], normal[2]]);
  return parts.some((p) => p.part === own) ? own : OVERALL;
}

/** The Eyedropper: loads object `id`'s texture for `part` (else its whole object's) and switches to Drop. False, with a toast, when the object can't take a texture. */
export function pickFrom(id: string, part: number): boolean {
  const doc = store.session?.doc;
  if (!doc) return false;
  const parts = doc.objectTextures(id);
  if (parts === null) {
    toast("This object can't take a texture.", "info");
    return false;
  }
  const p = parts.find((x) => x.part === part) ?? parts.find((x) => x.part === OVERALL);
  const texture = p ? p.texture : TEXTURE_NONE;
  setLoaded({ texture, name: textureName(texture) });
  setMaterialMode("drop");
  return true;
}

/** The Drop: applies the loaded material to object `id`'s `part` (else its whole object's), one undo step. False, with a toast, when there is nothing to drop or it can't take one. */
export function dropOn(id: string, part: number): boolean {
  const m = loadedMaterial();
  if (!m) {
    toast("Pick a material first: click an object with the Eyedropper, or choose a Material.", "info");
    return false;
  }
  const doc = store.session?.doc;
  const parts = doc?.objectTextures(id);
  if (parts === null || parts === undefined) {
    toast("This object can't take a texture.", "info");
    return false;
  }
  const target = parts.some((p) => p.part === part) ? part : OVERALL;
  const done = attempt("3D Material Drop", (s) => s.setObjectTexture(id, target, { texture: m.texture }));
  return done !== null;
}
