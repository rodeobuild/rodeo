// The files xref sources were read from, so a read with xref files can run in WebAssembly: dxf.wasm and dwg.wasm read
// each file again there (as dxfSource and dwgSource read it here) rather than take the sources across, which would cost
// more to copy than to read. dxfSource and dwgSource remember each source's file; a source made any other way (or read
// from pieces of text) has none, and a read given one stays in the TypeScript.

import type { XrefSource } from "./read.ts";

/** A source's file: a DXF's text or bytes, or a DWG's bytes. */
export type XrefFile = readonly ["dxf", string | Uint8Array] | readonly ["dwg", Uint8Array];

const files = new WeakMap<XrefSource, XrefFile>();

/** Remembers the file a source was read from (dxfSource and dwgSource call this). */
export function rememberXrefFile(source: XrefSource, file: XrefFile): void {
  files.set(source, file);
}

/**
 * The xref files as the modules take them, [name as given, kind, data] in the map's order, when every source's file is
 * known and of a kind in `kinds`; else null, and the read stays in the TypeScript.
 */
export function xrefFilesOf(xrefs: ReadonlyMap<string, XrefSource>, kinds: readonly XrefFile[0][]): [string, XrefFile[0], string | Uint8Array][] | null {
  const out: [string, XrefFile[0], string | Uint8Array][] = [];
  for (const [name, source] of xrefs) {
    const file = files.get(source);
    if (!file || !kinds.includes(file[0])) return null;
    out.push([name, file[0], file[1]]);
  }
  return out;
}
