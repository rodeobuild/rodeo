// @rodeo.build/mcad: reads the parts of SolidWorks, Inventor, Fusion 360, NX and Creo, CATIA, Solid Edge, Alibre, IronCAD,
// eDrawings and Creo View, and Parasolid, Shapr3D and Plasticity files. cadmpeg (a Rust reader compiled to WebAssembly, in
// several modules) turns each file into a STEP file, which @rodeo.build/step reads. The program loads the readers and passes them in: `convert` is the converter
// (it runs one format's module on a file's bytes), `load` is OpenCascade's loader (@rodeo.build/brep), and `xt` meshes
// the Parasolid streams of a Solid Edge part that cadmpeg can't read (optional). No DOM and no Node APIs.

import type { FormatLib, FormatSpec, ReadOptions } from "@rodeo.build/format";
import type { OcctLoader } from "@rodeo.build/brep";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { catpartSpec, edrawingsSpec, f3dSpec, iptSpec, ironcadSpec, alibreSpec, parSpec, plasticitySpec, prtSpec, pvzSpec, shaprSpec, sldprtSpec, xtSpec } from "./info.ts";
import { readNative, type CadConvert, type XtMeshStreams } from "./read.ts";

export * from "./info.ts";
export { readNative, candidatesOf, readConverted, answerNative, solidEdgeTransmitStreams, CadReaderMissing, type CadConvert, type CadFormat, type Cadmpeg, type CadmpegConverted, type Converted, type NativeFile, type NativeRequest, type NativeReply, type XtMeshStreams } from "./read.ts";
export { sniffOf } from "./sniff.ts";
export { wasm } from "./wasm.ts";

/** What the CAD readers are given besides the bytes: the converter and OpenCascade's loader, and the Parasolid mesher for a Solid Edge part. */
export interface NativeReadOptions extends ReadOptions {
  readonly convert?: CadConvert;
  readonly load?: OcctLoader;
  readonly xt?: XtMeshStreams;
}

/** A program's format, read through the CAD readers: the file is read by its name's extension (`name`, or the format's own extension when none is given). */
function libOf(spec: FormatSpec): FormatLib<Promise<MeshFile>> {
  return {
    ...spec,
    read: (bytes, options) => {
      const o = options as NativeReadOptions | undefined;
      if (!o?.convert || !o.load) throw new Error(`reading ${spec.name} needs the CAD readers: pass the converter (convert) and OpenCascade's loader (load)`);
      return readNative(bytes, o.name ?? `part.${spec.extensions[0]}`, o.convert, o.load, o.xt);
    },
  };
}

export const sldprt = libOf(sldprtSpec);
export const ipt = libOf(iptSpec);
export const f3d = libOf(f3dSpec);
export const prt = libOf(prtSpec);
export const catpart = libOf(catpartSpec);
export const par = libOf(parSpec);
export const alibre = libOf(alibreSpec);
export const ironcad = libOf(ironcadSpec);
export const edrawings = libOf(edrawingsSpec);
export const pvz = libOf(pvzSpec);
export const x_t = libOf(xtSpec);
export const shapr = libOf(shaprSpec);
export const plasticity = libOf(plasticitySpec);

/** Every format this package reads, by its id. */
export const CAD_LIBS = { sldprt, ipt, f3d, prt, catpart, par, alibre, ironcad, edrawings, pvz, x_t, shapr, plasticity } as const;
