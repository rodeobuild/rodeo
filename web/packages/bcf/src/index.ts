// @rodeo.build/bcf: reads BIM Collaboration Format files (.bcf, .bcfzip): issues with their comments, viewpoints,
// cameras, selections, colours and snapshots, and the named views and worksheet rows an issue list is made into.
// No DOM and no Node APIs. Its reader is also in Rust (bcf.wasm), which reads the same issues faster once handed to
// `wasm` (see wasm.ts).

import { NO_WASM, type FormatLib, type WriteOptions } from "@rodeo.build/format";
import { unzip } from "@rodeo.build/codecs";
import { bcfSpec } from "./info.ts";
import { readBcf as readBcfTs, type BcfFile } from "./read.ts";
import { wasm } from "./wasm.ts";
import { writeBcf, BCF_WRITE_VERSIONS, type BcfWriteVersion } from "./write.ts";

export { bcfSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { type BcfFile, type BcfTopic, type BcfCamera } from "./read.ts";
export { bcfRows, bcfView, bcfViews, freeName } from "./bcfViews.ts";
export { writeBcf, BCF_WRITE_VERSIONS, type BcfWriteVersion } from "./write.ts";

/**
 * Reads a BCF file (a .bcf or .bcfzip) into its issues as data: with bcf.wasm once handed to `wasm`, else read.ts.
 * Throws an Error when the bytes are not a zip or the zip has no markup.bcf.
 */
export function readBcf(bytes: Uint8Array, name: string): BcfFile {
  const file = wasm.call(0, [bytes, name]);
  return file === NO_WASM ? readBcfTs(bytes, name) : withZipReaders(file as BcfFile, bytes);
}

/**
 * Gives each model that the zip carries its reader (`inZip.read`): bcf.wasm gives the entry's path only, so its
 * bytes are inflated from `bytes` when asked, as read.ts's closures do.
 */
export function withZipReaders(file: BcfFile, bytes: Uint8Array): BcfFile {
  let zip: Map<string, () => Uint8Array> | undefined;
  for (const topic of file.topics) {
    for (const model of topic.files) {
      const inZip = model.inZip as { path: string } | undefined;
      if (!inZip) continue;
      const path = inZip.path;
      model.inZip = {
        path,
        read: () => {
          const files = (zip ??= unzip(bytes));
          return files.get(path)!();
        },
      };
    }
  }
  return file;
}

/** The format with its reader: the issues as data (a BcfFile); it draws nothing. */
export const bcf: FormatLib<BcfFile, BcfFile> = {
  ...bcfSpec,
  read: (bytes, options) => readBcf(bytes, options?.name ?? ""),
  write: (model, options?: WriteOptions) => {
    const version = options?.version ?? bcfSpec.writes;
    if (!BCF_WRITE_VERSIONS.includes(version as BcfWriteVersion)) throw new Error(`BCF ${version} is not written; it writes ${BCF_WRITE_VERSIONS.join(", ")}`);
    return writeBcf(model, version as BcfWriteVersion);
  },
};
