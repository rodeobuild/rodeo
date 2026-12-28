// Each of a model's pictures as one of a drawing's textures, made the first time a part shows it. Shared by the editor's
// import (app/meshImport.ts) and the converter's placer (convert/place.ts): the same names, the same spec, the same index.

import type { EditSession, ImageTextureSpec } from "@rodeo.build/vwx";
import type { MeshTexture } from "@rodeo.build/format";
import { classRefsOf } from "../app/classRefs.ts";

/**
 * Each image as one of the drawing's textures, made the first time a part shows it and named after
 * the file's material ("Brick 2" where "Brick" is taken); undefined for one that couldn't be made,
 * whose parts keep their colour. `made()` counts those made.
 */
export function textureMaker(s: EditSession, textures: readonly MeshTexture[], specs: readonly (ImageTextureSpec | null)[]): ((k: number) => number | undefined) & { made(): number; missed(): number } {
  const done = new Map<number, number | undefined>();
  const taken = new Set([...s.doc.layers().map((l) => l.name), ...classRefsOf(s.doc).map((c) => c.name), ...s.doc.resources().map((r) => r.name)]);
  const of = (k: number): number | undefined => {
    if (done.has(k)) return done.get(k);
    const spec = specs[k];
    let index: number | undefined;
    if (spec) {
      const base = textures[k].name.trim() || "Texture";
      let name = base;
      for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
      taken.add(name);
      try {
        index = s.addImageTexture(name, spec);
      } catch {
        index = undefined;
      }
    }
    done.set(k, index);
    return index;
  };
  // made(): the textures made; missed(): the ones a part asked for that could not be made (their parts keep their colour)
  return Object.assign(of, {
    made: () => [...done.values()].filter((x) => x !== undefined).length,
    missed: () => [...done.values()].filter((x) => x === undefined).length,
  });
}

/** What textureMaker returns: a texture index for a picture (undefined when it could not be made), with its counts. */
export type TextureOf = ReturnType<typeof textureMaker>;
