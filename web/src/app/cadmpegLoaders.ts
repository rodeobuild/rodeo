// The editor's loaders for cadmpeg's readers (@rodeo.build/mcad): each format's module script and its WebAssembly file,
// which only the program can locate (a URL the browser fetches, the files beside a bundle under Node). Each module is
// imported on its own when a file of that format is read, so nothing else of the readers is bundled with it. The
// package reads a part once it is given a converter (convertInWorker, or the command line's convertCad), which is built
// from these in nativeImport.worker.ts and convert/node.ts.

import type { CadFormat, Cadmpeg } from "@rodeo.build/mcad/read";

/** A format's module as its generated script exports it: to_step, and the two ways its WebAssembly is initialised. */
export interface CadModule extends Cadmpeg {
  default(input: { module_or_path: URL }): Promise<unknown>;
  initSync(input: { module: Uint8Array }): unknown;
}

/**
 * Each format's module script, imported on its own when a file of that format is read: nothing else of the readers is
 * bundled with it. The shared module reads several formats, for they need nearly the same code (scripts/cadmpeg-wasm.sh).
 */
export const MODULES: Readonly<Record<CadFormat, () => Promise<CadModule>>> = {
  sldprt: () => import("../../vendor/cadmpeg/sldprt/cadmpeg.js"),
  inventor: () => import("../../vendor/cadmpeg/inventor/cadmpeg.js"),
  fcstd: () => import("../../vendor/cadmpeg/shared/cadmpeg.js"),
  f3d: () => import("../../vendor/cadmpeg/f3d/cadmpeg.js"),
  nx: () => import("../../vendor/cadmpeg/shared/cadmpeg.js"),
  creo: () => import("../../vendor/cadmpeg/creo/cadmpeg.js"),
  solidedge: () => import("../../vendor/cadmpeg/solidedge/cadmpeg.js"),
  catia: () => import("../../vendor/cadmpeg/catia/cadmpeg.js"),
  alibre: () => import("../../vendor/cadmpeg/alibre/cadmpeg.js"),
  ironcad: () => import("../../vendor/cadmpeg/ironcad/cadmpeg.js"),
  edrawings: () => import("../../vendor/cadmpeg/edrawings/cadmpeg.js"),
  pvz: () => import("../../vendor/cadmpeg/pvz/cadmpeg.js"),
  xt: () => import("../../vendor/cadmpeg/shared/cadmpeg.js"),
  shapr3d: () => import("../../vendor/cadmpeg/shared/cadmpeg.js"),
  plasticity: () => import("../../vendor/cadmpeg/shared/cadmpeg.js"),
};

/** Each format's WebAssembly file as a URL the browser fetches; Vite emits each as its own asset. */
export const WASM: Readonly<Record<CadFormat, () => URL>> = {
  sldprt: () => new URL("../../vendor/cadmpeg/sldprt/cadmpeg_bg.wasm", import.meta.url),
  inventor: () => new URL("../../vendor/cadmpeg/inventor/cadmpeg_bg.wasm", import.meta.url),
  fcstd: () => new URL("../../vendor/cadmpeg/shared/cadmpeg_bg.wasm", import.meta.url),
  f3d: () => new URL("../../vendor/cadmpeg/f3d/cadmpeg_bg.wasm", import.meta.url),
  nx: () => new URL("../../vendor/cadmpeg/shared/cadmpeg_bg.wasm", import.meta.url),
  creo: () => new URL("../../vendor/cadmpeg/creo/cadmpeg_bg.wasm", import.meta.url),
  solidedge: () => new URL("../../vendor/cadmpeg/solidedge/cadmpeg_bg.wasm", import.meta.url),
  catia: () => new URL("../../vendor/cadmpeg/catia/cadmpeg_bg.wasm", import.meta.url),
  alibre: () => new URL("../../vendor/cadmpeg/alibre/cadmpeg_bg.wasm", import.meta.url),
  ironcad: () => new URL("../../vendor/cadmpeg/ironcad/cadmpeg_bg.wasm", import.meta.url),
  edrawings: () => new URL("../../vendor/cadmpeg/edrawings/cadmpeg_bg.wasm", import.meta.url),
  pvz: () => new URL("../../vendor/cadmpeg/pvz/cadmpeg_bg.wasm", import.meta.url),
  xt: () => new URL("../../vendor/cadmpeg/shared/cadmpeg_bg.wasm", import.meta.url),
  shapr3d: () => new URL("../../vendor/cadmpeg/shared/cadmpeg_bg.wasm", import.meta.url),
  plasticity: () => new URL("../../vendor/cadmpeg/shared/cadmpeg_bg.wasm", import.meta.url),
};

/**
 * A format's module, loaded and initialised from its WebAssembly: its bytes (Node's initSync), or where the
 * file is (a URL, the browser's init).
 */
export async function initCadmpeg(format: CadFormat, wasm: URL | Uint8Array): Promise<Cadmpeg> {
  const mod = await MODULES[format]();
  if (wasm instanceof Uint8Array) mod.initSync({ module: wasm });
  else await mod.default({ module_or_path: wasm });
  return mod;
}
