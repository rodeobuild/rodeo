// Written by `npx tsx scripts/rust.ts build`: each format package ported to Rust, with where its WebAssembly is beside
// the editor's bundle. formatWasm.ts fetches one the first time its format is read; until then, and if it fails,
// the package's TypeScript does the work.

export const FORMAT_WASM: Readonly<Record<string, () => URL>> = {
  "3ds": () => new URL("../../packages/3ds/3ds.wasm", import.meta.url),
  "3mf": () => new URL("../../packages/3mf/3mf.wasm", import.meta.url),
  ac3d: () => new URL("../../packages/ac3d/ac3d.wasm", import.meta.url),
  alembic: () => new URL("../../packages/alembic/alembic.wasm", import.meta.url),
  amf: () => new URL("../../packages/amf/amf.wasm", import.meta.url),
  c4d: () => new URL("../../packages/c4d/c4d.wasm", import.meta.url),
  citygml: () => new URL("../../packages/citygml/citygml.wasm", import.meta.url),
  cityjson: () => new URL("../../packages/cityjson/cityjson.wasm", import.meta.url),
  codecs: () => new URL("../../packages/codecs/codecs.wasm", import.meta.url),
  directx: () => new URL("../../packages/directx/directx.wasm", import.meta.url),
  e57: () => new URL("../../packages/e57/e57.wasm", import.meta.url),
  grasshopper: () => new URL("../../packages/grasshopper/grasshopper.wasm", import.meta.url),
  houdini: () => new URL("../../packages/houdini/houdini.wasm", import.meta.url),
  landxml: () => new URL("../../packages/landxml/landxml.wasm", import.meta.url),
  lwo: () => new URL("../../packages/lwo/lwo.wasm", import.meta.url),
  maya: () => new URL("../../packages/maya/maya.wasm", import.meta.url),
  ms3d: () => new URL("../../packages/ms3d/ms3d.wasm", import.meta.url),
  off: () => new URL("../../packages/off/off.wasm", import.meta.url),
  ply: () => new URL("../../packages/ply/ply.wasm", import.meta.url),
  rvm: () => new URL("../../packages/rvm/rvm.wasm", import.meta.url),
  stl: () => new URL("../../packages/stl/stl.wasm", import.meta.url),
  vox: () => new URL("../../packages/vox/vox.wasm", import.meta.url),
  vrml: () => new URL("../../packages/vrml/vrml.wasm", import.meta.url),
};
