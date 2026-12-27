// The converter's Node setup. Importing this file once, for its side effects, lets the converter run
// under Node (the command line, the MCP server's headless mode, the checks): it hands the converter the
// WebAssembly readers loaded the way Node loads them (web-ifc, rhino3dm, occt-import-js and rvt-rs). A browser never imports this
// file; a page hands its own loaders to useLibraries instead.

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { IfcReader } from "@rodeo.build/ifc/read";
import { type CadConvert, type CadFormat, type Cadmpeg, CadReaderMissing, readConverted } from "@rodeo.build/mcad/read";
import { initCadmpeg, WASM } from "../app/cadmpegLoaders.ts";
import { useModuleDir } from "../app/formatWasm.ts";
import { loadOcct } from "@rodeo.build/brep";
import { quickDeflate } from "@rodeo.build/rhino/quickDeflate";
import type { Rhino } from "@rodeo.build/rhino/read";
import { type Libraries, type RvtModule, useLibraries } from "./libs.ts";
import { loadXtMesherNode } from "./xtNode.ts";

let wasmDir: string | null = null;

/** Where the bundled WebAssembly sits when the converter isn't run from the source tree: the format packages' modules, rvt_bg.wasm and cadmpeg_xt_bg.wasm beside it, a CAD reader's under cadmpeg/, in the folder it has in vendor/cadmpeg. */
export function setWasmDir(dir: string): void {
  wasmDir = dir;
  // the format packages' own modules sit there too (cli/build.mjs)
  useModuleDir(pathToFileURL(`${dir}/`));
}

/** Each CAD module, loaded once in Node by the path of its WebAssembly; a failed load is tried again next time. */
const cadModules = new Map<string, Promise<Cadmpeg>>();

/** The WebAssembly a CAD format is read from: beside the bundle (the folder setWasmDir names), else the source tree's vendor/cadmpeg; null when it isn't there. */
function cadWasmPath(format: CadFormat): string | null {
  const source = fileURLToPath(WASM[format]());
  const path = wasmDir ? join(wasmDir, "cadmpeg", basename(dirname(source)), "cadmpeg_bg.wasm") : source;
  return existsSync(path) ? path : null;
}

/** The CAD parts' converter in Node: a format's module loads when a file of it is read; a format with no WebAssembly here is CadReaderMissing. */
const convertCad: CadConvert = async (format, bytes, name) => {
  const wasm = cadWasmPath(format);
  if (!wasm) throw new CadReaderMissing(`${format}'s WebAssembly isn't here`);
  let loading = cadModules.get(wasm);
  if (!loading) {
    loading = initCadmpeg(format, readFileSync(wasm));
    loading.catch(() => cadModules.delete(wasm));
    cadModules.set(wasm, loading);
  }
  const cad = await loading;
  try {
    return readConverted(cad.to_step(bytes, name));
  } catch (err) {
    // a module that trapped can't run again: it is loaded afresh next time
    if (err instanceof WebAssembly.RuntimeError) cadModules.delete(wasm);
    throw err;
  }
};

/** rhino3dm's own WebAssembly made to write faster (quickDeflate), as its options; nothing where its file can't be found, so it loads its own. */
function quickRhino(): { wasmBinary?: Uint8Array } {
  try {
    const wasmBinary = new Uint8Array(readFileSync(wasmDir ? join(wasmDir, "rhino3dm.wasm") : createRequire(import.meta.url).resolve("rhino3dm/rhino3dm.wasm")));
    return quickDeflate(wasmBinary) ? { wasmBinary } : {};
  } catch {
    return {};
  }
}

/** web-ifc's LogLevel.LOG_LEVEL_OFF */
const LOG_OFF = 6;

/** A loader that loads once and hands back the same thing after; a failed load is tried again next time. */
let rhinoLoading: Promise<Rhino> | null = null;

function once<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | null = null;
  return () => {
    loading ??= load().catch((err: unknown) => {
      loading = null;
      throw err;
    });
    return loading;
  };
}

useLibraries({
  // web-ifc's Node build finds its WebAssembly beside it, so Init takes no locate function
  ifc: once(async (): Promise<IfcReader> => {
    const lib = (await import("web-ifc")) as unknown as IfcReader["lib"];
    const api = new lib.IfcAPI();
    await api.Init();
    // web-ifc logs each line it can't read to stdout, where the command's --json and the MCP server's protocol go
    (api as unknown as { SetLogLevel(level: number): void }).SetLogLevel(LOG_OFF);
    return { lib, api };
  }),
  rhino: () => {
    rhinoLoading ??= (async () => {
      const { default: rhino3dm } = await import("rhino3dm");
      return (await rhino3dm(quickRhino())) as Rhino;
    })().catch((err: unknown) => {
      rhinoLoading = null;
      throw err;
    });
    return rhinoLoading;
  },
  releaseRhino: () => {
    rhinoLoading = null;
  },
  // occt-import-js's Node build finds its WebAssembly beside its script (the command line copies it there)
  occt: once(() => loadOcct()),
  occtFresh: () => loadOcct(),
  // the CAD parts' readers, format by format (see convertCad)
  convertCad,
  revit: once(async (): Promise<RvtModule> => {
    const rvt = await import("../../vendor/rvt-rs/rvt.js");
    const wasmPath = wasmDir ? join(wasmDir, "rvt_bg.wasm") : fileURLToPath(new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url));
    rvt.initSync({ module: readFileSync(wasmPath) });
    return rvt;
  }),
  // cadmpeg, which the 3D of solids whose edges don't make their faces needs (write.ts)
  xt: once(() => loadXtMesherNode(wasmDir ?? undefined)),
} satisfies Libraries);
