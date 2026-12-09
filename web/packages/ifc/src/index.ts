// @rodeo.build/ifc: reads and writes IFC, buildingSMART's BIM schema (the STEP text of IFC 2x3, IFC4 and IFC4X3, which
// web-ifc reads, and the IFC-XML and IFC-JSON encodings turned into it first). Read: a building model's elements as mesh
// parts, storeys and spaces, with their property sets. Write: a drawing's layers as storeys of meshes, spaces and records
// as IFC entities, in IFC 2x3, IFC4 or IFC4X3. No DOM and no Node APIs in the code; web-ifc's WebAssembly is found by the
// program that reads (see `ifcReader`).

import type { FormatLib, WriteOptions } from "@rodeo.build/format";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { ifcSpec } from "./info.ts";
import { type IfcMeshFile, type IfcReader, type IfcReadOptions, parseAnyIfc, ifcReader } from "./read.ts";
import { exportIfc, IFC_DEFAULT, type IfcVersion } from "./write.ts";

export { wasm } from "./wasm.ts";
export { ifcSpec, isIfcStepText } from "./info.ts";
export { ifcReader, parseAnyIfc, parseIfc, releaseIfc, isIfcJsonHead, asIfcSpf, type IfcMeshFile, type IfcReader, type IfcReadOptions } from "./read.ts";
export { exportIfc, exportIfcParts, ifcGuid, IFC_DEFAULT, IFC_VERSIONS, type IfcVersion } from "./write.ts";

/** What the IFC reader takes: its options, and how web-ifc is loaded (`reader`; left out, ifcReader() finds it beside Node's build). */
export interface IfcFileOptions extends IfcReadOptions {
  /** the file's name (the reader does not need it) */
  readonly name?: string;
  /** the loaded web-ifc (see ifcReader) */
  readonly reader?: () => Promise<IfcReader>;
}

/** What the IFC writer takes: the design layers written (their ids; left out, the visible design layers) and the file's name, whose base is the title. */
export interface IfcWriteOptions extends WriteOptions {
  readonly layers?: ReadonlySet<string>;
  readonly name?: string;
}

/** The IFC file as the bytes of its STEP text: the layers' storeys, the objects as elements, in the version asked for. */
function writeIfc(doc: VwxDocument, options: IfcWriteOptions = {}): Uint8Array {
  const layers = options.layers ?? new Set(doc.layers().filter((l) => l.kind === "design" && l.visibility !== "hidden").map((l) => l.id));
  const version = (options.version ?? IFC_DEFAULT) as IfcVersion;
  return new TextEncoder().encode(exportIfc(doc, layers, options.name ?? "", undefined, version));
}

/** IFC: read to its elements as mesh parts (a promise, as web-ifc loads first), and written from a drawing. */
export const ifc: FormatLib<Promise<IfcMeshFile>, VwxDocument> = {
  ...ifcSpec,
  read: (bytes, options?: IfcFileOptions) => (options?.reader ?? ifcReader)().then((reader) => parseAnyIfc(bytes, reader, options)),
  write: (doc, options?: IfcWriteOptions) => writeIfc(doc, options),
};
