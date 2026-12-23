// The pictures library parts paint themselves with (GDL's DEFINE TEXTURE): a photo tree's or a person's card, a painting, a
// screen. A script names a picture of the library by its file name, or gives the number of one packed in the part's own file: a
// GDLP section ("PLDG", "WW", u16 version, u32 length of the picture and its type, u32 number, the MIME type NUL-ended, the
// picture; GIFF, the part's preview, is laid out the same with number 0). The building model carries each body's as
// `picture` (gdlParts.ts); here they are found, decoded by the program (ArchicadPictures) and laid on the bodies: once over a
// flat card of the picture's size, else in copies of its size.
//
// GDL turns a photo card to whoever looks (GLOB_EYEPOS_X, _Y); a drawing's stays put, so a card about as wide as it is high
// (a tree, a bush) gets a second one across it and shows from every side. A tall narrow one (a person) stays one card.

import type { Body, BuildingModel, Material, TextureImage } from "@rodeo.build/vwx/building";
import { imageFileKey } from "./imageColors.ts";
import type { LibraryFile } from "./libparts.ts";
import type { ArchicadPictures, LibraryPicture } from "./model.ts";

/** how far off its plane a card's corner may lie, mm */
const FLAT_MM = 1;
/** how far a card's side may be off the picture's size and still take one copy of it whole */
const FIT = 0.1;
/** a cut-out card at most this many times as high as wide gets a second one across it */
const CROSSED = 2.2;

const HEAD = 16;

/** The picture of number `number` packed in the library part file `file`; null when it has none. */
export function packedPicture(file: LibraryFile, number: number): LibraryPicture | null {
  for (const s of file.gsm?.sections ?? []) {
    if (s.name !== "GDLP" || s.length <= HEAD) continue;
    const d = file.bytes.subarray(s.offset, s.offset + s.length);
    if (new DataView(d.buffer, d.byteOffset, d.byteLength).getUint32(12, true) !== number) continue;
    const end = d.indexOf(0, HEAD);
    if (end < 0 || end - HEAD > 64) return null;
    const mime = new TextDecoder().decode(d.subarray(HEAD, end));
    return mime.startsWith("image/") ? { mime, bytes: d.slice(end + 1) } : null;
  }
  return null;
}

/** The bodies of a model's openings and objects. */
function* bodiesOf(model: BuildingModel): Generator<Body> {
  for (const list of [model.openings, model.objects]) for (const e of list) yield* e.bodies;
}

/** Whether any body of the model has a picture of its own to lay. */
export const hasPartPictures = (model: BuildingModel): boolean => {
  for (const b of bodiesOf(model)) if (b.picture) return true;
  return false;
};

/** The pictures the model's bodies ask for, by their key, found in the project's library. */
export function partPictureFiles(model: BuildingModel, library: readonly LibraryFile[]): Map<string, LibraryPicture> {
  const wanted = new Map<string, boolean>();
  for (const b of bodiesOf(model)) if (b.picture) wanted.set(b.picture.key, (wanted.get(b.picture.key) ?? false) || b.picture.cutOut);
  const out = new Map<string, LibraryPicture>();
  if (!wanted.size) return out;
  const parts = new Map<string, LibraryFile[]>();
  const images = new Map<string, LibraryFile>();
  for (const f of library) {
    if (f.gsm) (parts.get(f.fileName) ?? parts.set(f.fileName, []).get(f.fileName)!).push(f);
    else if (f.mime.startsWith("image/") && !images.has(imageFileKey(f.fileName))) images.set(imageFileKey(f.fileName), f);
  }
  for (const [key, cutOut] of wanted) {
    const own = /^(.*)#(\d+)$/s.exec(key);
    let found: LibraryPicture | null | undefined;
    if (own) for (const f of parts.get(own[1]!) ?? []) found ??= packedPicture(f, Number(own[2]));
    else found = images.get(imageFileKey(key));
    if (found) out.set(key, { bytes: found.bytes, mime: found.mime, ...(cutOut ? { cutOut } : {}) });
  }
  return out;
}

type V3 = readonly [number, number, number];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 | null => {
  const l = Math.hypot(...a);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : null;
};

/** The plane a flat body lies in, as the way it looks out of (its first face's corners run anticlockwise seen from there); null when it isn't flat. */
function planeOf(b: Body): V3 | null {
  let n: V3 = [0, 0, 0];
  const at = (k: number): V3 => [b.xyz[k]!, b.xyz[k + 1]!, b.xyz[k + 2]!];
  const o = at(0);
  const from = b.starts[0]!;
  const to = b.starts[1] ?? b.xyz.length;
  for (let k = from; k + 5 < to; k += 3) {
    const p = at(k);
    const q = at(k + 3);
    const c = cross([p[0] - o[0], p[1] - o[1], p[2] - o[2]], [q[0] - o[0], q[1] - o[1], q[2] - o[2]]);
    n = [n[0] + c[0], n[1] + c[1], n[2] + c[2]];
  }
  const u = unit(n);
  if (!u) return null;
  for (let k = 0; k + 2 < b.xyz.length; k += 3) if (!(Math.abs(dot([b.xyz[k]! - o[0], b.xyz[k + 1]! - o[1], b.xyz[k + 2]! - o[2]], u)) <= FLAT_MM)) return null;
  return u;
}

/**
 * A flat body with its picture's coordinates: one copy whole where the body is the picture's size, else copies of that size from
 * its lower left corner. `crossed`, a cut-out card standing upright gets its second across it. Null when the body isn't flat (its
 * picture is then laid by the plane each face looks out of, as a surface's is).
 */
export function laidOnCard(b: Body, crossed: boolean): Pick<Body, "xyz" | "starts" | "uvs"> | null {
  const picture = b.picture;
  if (!picture || b.starts.length < 2 || b.xyz.length < 9) return null;
  const n = planeOf(b);
  if (!n) return null;
  const right = unit(cross([0, 0, 1], n)) ?? [1, 0, 0];
  const up = cross(n, right);
  let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let k = 0; k + 2 < b.xyz.length; k += 3) {
    const p: V3 = [b.xyz[k]!, b.xyz[k + 1]!, b.xyz[k + 2]!];
    const [u, v] = [dot(p, right), dot(p, up)];
    [u0, u1, v0, v1] = [Math.min(u0, u), Math.max(u1, u), Math.min(v0, v), Math.max(v1, v)];
  }
  const [w, h] = [u1 - u0, v1 - v0];
  if (!(w > 0 && h > 0)) return null;
  const whole = Math.abs(w - picture.width) <= FIT * picture.width && Math.abs(h - picture.height) <= FIT * picture.height;
  const [du, dv] = whole ? [w, h] : [picture.width, picture.height];
  const uvs: number[][] = [];
  for (let i = 0; i + 1 < b.starts.length; i++) {
    const face: number[] = [];
    for (let k = b.starts[i]!; k + 2 < b.starts[i + 1]!; k += 3) {
      const p: V3 = [b.xyz[k]!, b.xyz[k + 1]!, b.xyz[k + 2]!];
      face.push((dot(p, right) - u0) / du, (dot(p, up) - v0) / dv);
    }
    uvs.push(face);
  }
  if (!crossed || !whole || Math.abs(n[2]) > 0.01 || h > CROSSED * w) return { xyz: b.xyz, starts: b.starts, uvs };
  // the second card: the first turned a quarter about the upright line through its middle
  const mid = (u0 + u1) / 2;
  const depth = dot([b.xyz[0]!, b.xyz[1]!, b.xyz[2]!], n);
  const [cx, cy] = [right[0] * mid + n[0] * depth, right[1] * mid + n[1] * depth];
  const size = b.xyz.length;
  const xyz = new Float64Array(size * 2);
  xyz.set(b.xyz);
  for (let k = 0; k + 2 < size; k += 3) {
    xyz[size + k] = cx - (b.xyz[k + 1]! - cy);
    xyz[size + k + 1] = cy + (b.xyz[k]! - cx);
    xyz[size + k + 2] = b.xyz[k + 2]!;
  }
  const starts = [...b.starts, ...Array.from(b.starts).slice(1).map((s) => s + size)];
  return { xyz, starts: b.starts instanceof Uint32Array ? Uint32Array.from(starts) : (starts as unknown as Body["starts"]), uvs: [...uvs, ...uvs.map((f) => [...f])] };
}

/** Lays the decoded pictures (by key) on the model's bodies that ask for them, each picture a texture and a material of the model's. */
export function layPartPictures(model: BuildingModel, images: ReadonlyMap<string, TextureImage>): void {
  if (!images.size) return;
  const materials = model.materials as Material[];
  const textures = (model.textures ??= []) as TextureImage[];
  const made = new Map<string, number>();
  const laid = (b: Body): Body => {
    const image = b.picture && images.get(b.picture.key);
    if (!b.picture || !image) return b;
    const { key, width, height, cutOut } = b.picture;
    const { picture: _picture, color: _color, opacity, ...rest } = b;
    const color = { r: image.color[0], g: image.color[1], b: image.color[2] };
    const id = `${key}|${Math.round(width)}|${Math.round(height)}`;
    let material = made.get(id);
    if (material === undefined) {
      const name = key.replace(/\.[a-z0-9]{2,4}(?=#|$)/i, "").replace("#", " ");
      material = materials.push({ name, color, texture: { image: textures.push(image) - 1, width, height, rotation: 0 } }) - 1;
      made.set(id, material);
    }
    // the see-through a card had only for want of its picture goes; a pane's own stays
    return { ...rest, ...(laidOnCard(b, cutOut && !!image.mask) ?? {}), color, material, ...(opacity !== undefined && !cutOut ? { opacity } : {}) };
  };
  for (const list of [model.openings, model.objects]) for (const e of list) if (e.bodies.some((b) => b.picture)) e.bodies = e.bodies.map(laid);
}

/** The model with its parts' own pictures laid on them; `library` (the project's library files) is read only when a part has one. */
export async function withPartPictures<M extends BuildingModel>(model: M, library: () => readonly LibraryFile[], pictures: Pick<ArchicadPictures, "surfaceTextureImages"> | undefined): Promise<M> {
  if (pictures && hasPartPictures(model)) layPartPictures(model, await pictures.surfaceTextureImages(partPictureFiles(model, library())));
  return model;
}
