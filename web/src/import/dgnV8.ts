// MicroStation V8 design files (.dgn): the OLE compound file reading side, through
// cadkit-wasm (MIT OR Apache-2.0, from github.com/TNYCL/cadkit, a clean-room Rust reader built to
// WebAssembly; version 0.5.6). Rodeo's own reader (import/dgn.ts) takes V7 only: V8 keeps its elements in
// zlib-compressed pages whose layout is not public, so cadkit reads them and gives back a document.
// Rodeo takes that document the way a DXF comes in: cadkit writes it as a DXF (its levels become the
// DXF layers, its cells blocks, its colours and line styles the entity's own), and the DXF reader
// (import/dxf.ts, parseDxf) reads the bytes, so a V8 file draws through the same path as a DXF.
//
// cadkit-wasm loads its own .wasm, so it is imported lazily: only a V8 file pays for it. In the browser
// its default export (init) fetches that .wasm; under Node the package is ready on load.

import type { WarningInfo } from "cadkit-wasm";
import { isCompoundFile } from "./cfb.ts";
import { parseDxf, type DxfDrawing } from "./dxf.ts";
import { readDgnV8Revision } from "./dgnV8Header.ts";

/** The cadkit-wasm module, as its browser declarations give it. */
type Cadkit = typeof import("cadkit-wasm");

let loaded: Promise<Cadkit> | null = null;

/**
 * The cadkit-wasm module, loaded and initialised once. A failed load is forgotten, so a later
 * try loads it again.
 */
export function loadCadkit(): Promise<Cadkit> {
  if (!loaded) {
    loaded = (async () => {
      const mod = await import("cadkit-wasm");
      // the browser build needs its .wasm fetched; the Node build has none to fetch and no init
      if (typeof mod.default === "function") await mod.default();
      return mod;
    })();
    loaded.catch(() => {
      loaded = null;
    });
  }
  return loaded;
}

/** The facts of a V8 file that cadkit reads from its header and models, before anything is drawn. */
export interface DgnV8Info {
  /** the application that wrote the file, as its summary gives it (e.g. "Teigha DGN 4.02.2.0"); null when none */
  readonly application: string | null;
  /** the text code page the file names, when it names one */
  readonly codepage: string | null;
  /** metres per master unit, as the file's units give them; null when the file names none */
  readonly metersPerUnit: number | null;
  readonly is3d: boolean | null;
  /** the file's format revision from its Dgn~H stream (5, 9, 102, 103, 104, 202 on the public files); null when it states none (see dgnV8Header.ts) */
  readonly revision: number | null;
  /** how many models the file holds (sheets and 2D and 3D models alike) */
  readonly models: number;
  /** the number of levels (layers) in the file's level table */
  readonly levels: number;
  /** the top-level elements of the first model, before its groups and cells are opened */
  readonly elements: number;
  /** what cadkit says it could not read or did not keep, as it reports it */
  readonly warnings: readonly WarningInfo[];
}

/** A V8 file read as a DXF drawing, with what it holds in cadkit's own terms. */
export interface DgnV8Read {
  readonly drawing: DxfDrawing;
  readonly info: DgnV8Info;
}

/** Whether the bytes are a compound file, which a V8 design file is (other compound files are refused by cadkit). */
export function isDgnV8(bytes: Uint8Array): boolean {
  return isCompoundFile(bytes);
}

/**
 * A V8 design file read by cadkit and then by the DXF reader. Throws when cadkit does not read the file as
 * a DGN (a compound file of another kind, or a damaged one), with cadkit's own message.
 */
export async function readDgnV8(bytes: Uint8Array): Promise<DgnV8Read> {
  const cad = await loadCadkit();
  let summary: ReturnType<Cadkit["inspect"]>;
  try {
    summary = cad.inspect(bytes);
  } catch (err) {
    throw new Error(`not a MicroStation V8 design file: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (summary.format !== "dgn_v8") throw new Error(`not a MicroStation V8 design file (cadkit reads it as ${summary.format})`);
  const revision = await readDgnV8Revision(bytes);
  const doc = cad.read(bytes);
  try {
    const info = doc.info();
    const written = doc.toDxfBytesWithReport();
    // the drawing's units are cadkit's own (its metres per unit), which win over the DXF header's $INSUNITS
    const drawing = parseDxf(written.bytes);
    const metersPerUnit = summary.units?.meters_per_unit ?? null;
    const skipped: Record<string, number> = { ...drawing.skipped };
    for (const w of written.warnings) {
      const key = skippedKey(w);
      skipped[key] = (skipped[key] ?? 0) + 1;
    }
    const warnings = doc.warnings();
    return {
      drawing: {
        ...drawing,
        skipped,
        mmPerUnit: metersPerUnit !== null ? metersPerUnit * 1000 : drawing.mmPerUnit,
      },
      info: {
        application: summary.application,
        codepage: summary.codepage,
        metersPerUnit,
        is3d: summary.is_3d,
        revision,
        models: info.models.length,
        levels: info.layerCount,
        elements: info.models[0]?.entities ?? 0,
        warnings,
      },
    };
  } finally {
    doc.free();
  }
}

/**
 * The name a cadkit warning that the DXF writer raised is counted under in the import's "skipped" list:
 * "dgn.type_36" becomes "DGN type 36", so the toast names the element type that was left out.
 */
function skippedKey(w: WarningInfo): string {
  const m = /^dgn\.type_(\d+)$/.exec(w.message.split(":")[0] ?? "");
  if (m) return `DGN type ${m[1]}`;
  return w.message.split(":")[0] || w.code;
}
