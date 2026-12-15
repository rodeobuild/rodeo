// The zip container of a SketchUp 2025 file in Rust (skp.wasm's operations 9 and up, ../rust/src/deflate.rs and zip.rs):
// fflate's deflateSync as openskp's buildZip calls it (the level from the entry's flag, the hash bits from the length, which
// Math.log gives here, in the engine) and the rest of the zip. Every answer is the same bytes openskp writes; where the module
// is not in use, or hands a call back, the caller writes the file with openskp as before.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** the operation skp.wasm runs fflate's deflate on (rust/src/lib.rs, operation 9) */
export const DEFLATE_OP = 9;
/** the operation skp.wasm writes a file's zip with (rust/src/lib.rs, operation 10: zip.rs) */
export const ZIP_OP = 10;

/** an archive entry as openskp's ZipEntry holds it: its name, data, flag and internal attribute (its level follows the flag) */
export interface ZipEntryLike {
  readonly name: string;
  readonly data: Uint8Array;
  readonly flag: number;
  readonly internalAttr: number;
}

/** openskp's utf8Encode: a name with an unpaired surrogate throws there, and so here */
function utf8Name(name: string): Uint8Array {
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= name.length || name.charCodeAt(i + 1) < 0xdc00 || name.charCodeAt(i + 1) > 0xdfff) throw new Error("string contains an unpaired UTF-16 surrogate");
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new Error("string contains an unpaired UTF-16 surrogate");
    }
  }
  return new TextEncoder().encode(name);
}

/**
 * The .skp file's bytes from its header and archive entries, in order (openskp's buildSkp): the zip written by the module.
 * The level is openskp's ZipEntry.level (flag 2 gives 9, flag 0 gives 0, else 1) and the hash bits are fflate's, from the length.
 */
export function zipRust(header: Uint8Array, entries: readonly ZipEntryLike[]): Uint8Array | typeof NO_WASM {
  const input = {
    header,
    entries: entries.map((e) => {
      const level = e.flag === 2 ? 9 : e.flag === 0 ? 0 : 1;
      const mem = level === 0 ? 0 : Math.ceil(Math.max(8, Math.min(13, Math.log(e.data.length))) * 1.5);
      return { name: utf8Name(e.name), data: e.data, flag: e.flag, internalAttr: e.internalAttr, level, mem };
    }),
  };
  const out = wasm.call(ZIP_OP, input);
  return out instanceof Uint8Array ? out : NO_WASM;
}

/** the warm-up input for operation 10 (format's WasmSlot.warmWith): a header with its trailer, a meta and a model.dat */
export function zipWarmInput(): Record<string, unknown> {
  const header = new Uint8Array([86, 70, 70, 8, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
  const meta = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const model = new Uint8Array([9, 8, 7, 6, 5]);
  return {
    header,
    entries: [
      { name: utf8Name("meta/model_thumbnail.png"), data: model, flag: 0, internalAttr: 0, level: 0, mem: 0 },
      { name: utf8Name("meta/meta.dat"), data: meta, flag: 6, internalAttr: 0, level: 1, mem: 12 },
      { name: utf8Name("model.dat"), data: model, flag: 6, internalAttr: 0, level: 1, mem: 12 },
    ],
  };
}

/**
 * fflate's deflateSync(data, { level }) from the module: the bytes fflate gives for the same level. The hash bits are
 * fflate's dopt formula (its mem, from the length), so the module's matcher is the one fflate runs.
 */
export function deflateRust(data: Uint8Array, level: number): Uint8Array | typeof NO_WASM {
  const mem = level === 0 ? 0 : Math.ceil(Math.max(8, Math.min(13, Math.log(data.length))) * 1.5);
  const out = wasm.call(DEFLATE_OP, { data, level, mem });
  return out instanceof Uint8Array ? out : NO_WASM;
}
