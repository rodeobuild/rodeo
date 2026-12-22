// Makes a model's pictures ready to be textures (textureSpecs.ts) off the page: a home's hundred pictures held it for half
// a second. A few workers share them, and end with the last. A model of a few small pictures, or a browser with no canvas
// in its workers, has them made on the page.

import type { MeshTexture } from "@rodeo.build/format";
import type { ImageTextureSpec } from "@rodeo.build/vwx";
import type { TextureReply, TextureRequest } from "./texture.worker.ts";
import { textureSpec } from "./textureSpecs.ts";

/** This many pictures, or this many bytes of them, are worth the workers' start (some 50 ms). */
const ASIDE_COUNT = 6;
const ASIDE_BYTES = 2 << 20;
const MAX_WORKERS = 4;

/** Each picture as addImageTexture takes it, in order; null for one the browser can't open. */
export async function textureSpecs(textures: readonly MeshTexture[], mm: number): Promise<(ImageTextureSpec | null)[]> {
  let bytes = 0;
  for (const t of textures) bytes += t.image.length;
  const aside = textures.length >= ASIDE_COUNT || bytes >= ASIDE_BYTES;
  const made = aside && typeof Worker === "function" && typeof OffscreenCanvas === "function" ? await inWorkers(textures, mm) : [];
  // here: all of them, or those a worker that stopped left
  return Promise.all(textures.map((t, k) => (made[k] !== undefined ? made[k] : textureSpec(t, mm))));
}

/** The pictures made in workers, by their place in `textures`; undefined for one no worker answered. */
function inWorkers(textures: readonly MeshTexture[], mm: number): Promise<(ImageTextureSpec | null | undefined)[]> {
  return new Promise((resolve) => {
    const out: (ImageTextureSpec | null | undefined)[] = new Array(textures.length).fill(undefined);
    const count = Math.min(MAX_WORKERS, textures.length, Math.max(1, (navigator.hardwareConcurrency || 4) - 1));
    let next = 0;
    let working = 0;
    const end = (w: Worker | null): void => {
      w?.terminate();
      if (--working === 0) resolve(out);
    };
    const give = (w: Worker): void => {
      if (next >= textures.length) return end(w);
      const at = next++;
      const { image, ...rest } = textures[at]!;
      // a copy of the picture alone: a reader's pictures can be parts of the whole file's bytes, which would all go with it
      const own = image.slice();
      try {
        w.postMessage({ at, texture: { ...rest, image: own }, mm } satisfies TextureRequest, [own.buffer]);
      } catch {
        end(w);
      }
    };
    working = count;
    for (let k = 0; k < count; k++) {
      let w: Worker;
      try {
        w = new Worker(new URL("./texture.worker.ts", import.meta.url), { type: "module" });
      } catch {
        end(null);
        continue;
      }
      w.onmessage = ({ data: { at, spec } }: MessageEvent<TextureReply>) => {
        out[at] = spec && { ...spec, image: spec.image ?? textures[at]!.image };
        give(w);
      };
      w.onerror = (e) => {
        e.preventDefault();
        end(w);
      };
      give(w);
    }
  });
}
