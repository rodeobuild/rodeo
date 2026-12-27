// SketchUp's saved views, the scenes' cameras and the model's own, as the importer's named views
// (MeshView): each in millimetres, z up, looking the way SketchUp's camera does. SketchUp keeps
// coordinates in inches; its camera's field of view is the angle up the window's height, as
// SketchUp measures it unless a camera's aspect ratio is fixed (Camera#fov_is_height? in its Ruby API),
// and the window is taken as 4 by 3 (the file as openskp reads it does not say the window's shape).
import type { MeshView } from "@rodeo.build/format";
import type { Page, ViewCamera } from "openskp";

/** millimetres in an inch */
const MM = 25.4;
/** the window's width over its height, which the file does not give */
const ASPECT = 4 / 3;
/** the near plane, in millimetres, where a perspective view's frustum is measured */
const NEAR = 10;

type V3 = [number, number, number];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const length = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 | null => {
  const n = length(a);
  return n > 1e-12 ? scale(a, 1 / n) : null;
};

/**
 * The tags a scene shows and hides when it is opened, by name: the ones it hides, and every other tag of the model shown
 * (a scene that saves its visible tags hides nothing else). Null when the scene doesn't save its tags, so opening it
 * leaves them as they are.
 */
export function sceneClasses(page: Pick<Page, "useHiddenLayers" | "hiddenLayers">, tags: readonly string[]): Record<string, "visible" | "hidden"> | undefined {
  if (page.useHiddenLayers === false) return undefined;
  const hidden = new Set(page.hiddenLayers);
  const out: Record<string, "visible" | "hidden"> = {};
  for (const name of tags) out[name] = hidden.has(name) ? "hidden" : "visible";
  for (const name of hidden) out[name] = "hidden";
  return out;
}

/** A saved scene's view, or the model's camera (`name`), as a MeshView; null when the file gives it no eye or target. */
export function skpView(name: string, cam: Pick<Page | ViewCamera, "eye" | "target" | "up" | "fov" | "parallel" | "orthoHeight">, classes?: MeshView["classes"]): MeshView | null {
  const eye = cam.eye;
  const target = cam.target;
  if (!eye || !target) return null;
  const at: V3 = [eye[0] * MM, eye[1] * MM, eye[2] * MM];
  const look: V3 = [target[0] * MM, target[1] * MM, target[2] * MM];
  const direction = unit(sub(look, at));
  if (!direction) return null;
  // the up vector made square to the way it looks, else z up
  const given: V3 = cam.up ? [cam.up[0], cam.up[1], cam.up[2]] : [0, 0, 1];
  const up = unit(sub(given, scale(direction, dot(given, direction)))) ?? [0, 0, 1];
  const right = unit(cross(direction, up)) ?? [1, 0, 0];
  let frustum: MeshView["frustum"];
  let projection: MeshView["projection"];
  if (cam.parallel) {
    // a parallel view's extent is its visible height, across by the window's shape
    const half = (cam.orthoHeight * MM) / 2;
    frustum = { left: -half * ASPECT, right: half * ASPECT, bottom: -half, top: half, near: NEAR };
    projection = "parallel";
  } else {
    const fov = cam.fov > 0 && cam.fov < 180 ? cam.fov : 35;
    // the field of view is measured up the window's height
    const half = NEAR * Math.tan((fov * Math.PI) / 360);
    frustum = { left: -half * ASPECT, right: half * ASPECT, bottom: -half, top: half, near: NEAR };
    projection = "perspective";
  }
  return { name, projection, location: at, direction, up, right, frustum, target: look, ...(classes ? { classes } : {}) };
}
