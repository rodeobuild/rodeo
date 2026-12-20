// @rodeo.build/step: reads STEP (AP203, AP214, AP242), IGES and OpenCascade BREP files, and writes STEP and IGES 5.3 from
// triangles. The readers mesh the shapes through OpenCascade (occt-import-js, @rodeo.build/brep), which the program loads
// and passes in as its `load` option: nothing here loads WebAssembly from a path. No DOM and no Node APIs.

import type { FormatLib, ReadOptions as FormatReadOptions, WriteOptions } from "@rodeo.build/format";
import type { OcctLoader } from "@rodeo.build/brep";
import { encodeParts } from "@rodeo.build/codecs";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import { brepSpec, igesSpec, stepSpec } from "./info.ts";
import { readBrep, readIges, readStep, type ReadOptions } from "./read.ts";
import { exportStep, STEP_DEFAULT, type StepVersion } from "./write.ts";
import { exportIges } from "./igesWrite.ts";

export { brepSpec, igesSpec, stepSpec } from "./info.ts";
export { readBrep, readIges, readStep, BATCH_BYTES, schemaNote, stepTextBytes, type ReadOptions } from "./read.ts";
export { exportIges, type IgesExport } from "./igesWrite.ts";
export { wasm } from "./wasm.ts";
export { exportStep, STEP_DEFAULT, STEP_VERSIONS, type StepExport, type StepVersion } from "./write.ts";

/** What the STEP, IGES and BREP readers are given besides the bytes: OpenCascade's loader (a fresh instance for each batch of a big file), and where progress goes. */
export interface OcctReadOptions extends FormatReadOptions {
  readonly load?: OcctLoader;
  readonly progress?: (text: string) => void;
  readonly batch?: number;
}

/** What the STEP and IGES writers are given besides the model: the file's base name for its title, and for STEP whether each face is a body of its own. */
export interface StepWriteOptions extends WriteOptions {
  readonly title?: string;
  readonly trimmed?: boolean;
}

const loaderOf = (options?: FormatReadOptions): OcctLoader => {
  const load = (options as OcctReadOptions | undefined)?.load;
  if (!load) throw new Error("reading STEP, IGES and BREP needs OpenCascade: pass its loader as the load option");
  return load;
};

const readerOf = (options?: FormatReadOptions): ReadOptions => {
  const o = options as OcctReadOptions | undefined;
  return { ...(o?.progress === undefined ? {} : { progress: o.progress }), ...(o?.batch === undefined ? {} : { batch: o.batch }) };
};

/** STEP: read (through OpenCascade) and written as AP214 unless another version is asked for. */
export const step: FormatLib<Promise<MeshFile>, Model3D> = {
  ...stepSpec,
  read: (bytes, options) => readStep(bytes, loaderOf(options), readerOf(options)),
  write: (model, options) => {
    const o = options as StepWriteOptions | undefined;
    return encodeParts(exportStep(model, o?.trimmed ?? false, o?.title ?? "", undefined, (o?.version ?? STEP_DEFAULT) as StepVersion).parts);
  },
};

/** IGES: read (through OpenCascade, with the wireframe read by the package's own reader) and written as IGES 5.3. */
export const iges: FormatLib<Promise<MeshFile>, Model3D> = {
  ...igesSpec,
  read: (bytes, options) => readIges(bytes, loaderOf(options), readerOf(options)),
  write: (model, options) => {
    const o = options as StepWriteOptions | undefined;
    return encodeParts(exportIges(model, o?.trimmed ?? false, o?.title ?? "").parts);
  },
};

/** OpenCascade's text BREP: read (through OpenCascade); the binary one is refused. */
export const brep: FormatLib<Promise<MeshFile>, Model3D> = {
  ...brepSpec,
  read: (bytes, options) => readBrep(bytes, loaderOf(options), readerOf(options)),
};
