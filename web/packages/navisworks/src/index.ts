// @rodeo.build/navisworks: reads Autodesk Navisworks cache files (.nwc, .nwd): the model tree with its names and groups, its triangles
// with their colours and property tabs. A .nwf federation opens no geometry of its own and is refused, naming the models it lists.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.
//
// The readers below are the package's functions by their own names; each runs in navisworks.wasm (its Rust) once `wasm`
// has the module, else in read.ts, with the same values.

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { navisworksSpec } from "./info.ts";
import {
  navisworksDirectory as navisworksDirectoryTs,
  navisworksModel as navisworksModelTs,
  navisworksSections as navisworksSectionsTs,
  parseNavisworks as parseNavisworksTs,
  readNwf as readNwfTs,
  type NavisworksEntry,
  type NavisworksSection,
  type NavisworksStats,
} from "./read.ts";
import { wasm } from "./wasm.ts";

export { navisworksSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export type { NavisworksEntry, NavisworksSection, NavisworksStats } from "./read.ts";

/** The section headers of a file, in file order. */
export function navisworksSections(bytes: Uint8Array): NavisworksSection[] {
  const v = wasm.call(0, [bytes]);
  return v === NO_WASM ? navisworksSectionsTs(bytes) : (v as NavisworksSection[]);
}

/** The DbCache directory: the segments the file lists, in file order; null when the file has none. */
export function navisworksDirectory(bytes: Uint8Array): NavisworksEntry[] | null {
  const v = wasm.call(1, [bytes]);
  return v === NO_WASM ? navisworksDirectoryTs(bytes) : (v as NavisworksEntry[] | null);
}

/** A .nwc or .nwd as its MeshFile of parts; the stats, when asked for, are filled as the TypeScript fills them. */
export function parseNavisworks(bytes: Uint8Array, name: string, stats?: NavisworksStats): MeshFile {
  const out = wasm.call(2, [bytes, name]);
  if (out === NO_WASM) return parseNavisworksTs(bytes, name, stats);
  const r = out as { model: Omit<MeshFile, "parts"> & { parts: Record<string, unknown>[] }; stats: NavisworksStats };
  if (stats) {
    stats.chunks = r.stats.chunks;
    stats.fragments = r.stats.fragments;
    stats.records = r.stats.records;
    stats.recordsParsed = r.stats.recordsParsed;
    stats.primitives = r.stats.primitives;
    stats.triangles = r.stats.triangles;
    stats.fragmentMismatches = r.stats.fragmentMismatches;
  }
  return toMesh(r.model);
}

/**
 * A .nwc or .nwd as the import reads it; a .nwf federation is refused with the models it names.
 */
export function navisworksModel(bytes: Uint8Array, name: string): MeshFile {
  const out = wasm.call(4, [bytes, name]);
  if (out === NO_WASM) return navisworksModelTs(bytes, name);
  return toMesh(out as Parameters<typeof toMesh>[0]);
}

/** A .nwf federation's model list: the files its scene set and path map name. */
export function readNwf(bytes: Uint8Array): string[] {
  const v = wasm.call(3, [bytes]);
  return v === NO_WASM ? readNwfTs(bytes) : (v as string[]);
}

/**
 * The module's model as the MeshFile read.ts gives: its faces, which come as one flat array of nine numbers a face,
 * split into the number[] triples read.ts makes, and each part's keys kept in their order.
 */
function toMesh(model: { parts: Record<string, unknown>[] } & Omit<MeshFile, "parts">): MeshFile {
  const parts = model.parts.map((p) => {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(p)) {
      if (key !== "faces") {
        out[key] = p[key];
        continue;
      }
      const flat = p.faces as Float64Array;
      const faces: number[][] = [];
      for (let i = 0; i < flat.length; i += 9) faces.push(Array.from(flat.subarray(i, i + 9)));
      out.faces = faces;
    }
    return out;
  });
  return { parts, skipped: model.skipped, warnings: model.warnings, frame: model.frame } as unknown as MeshFile;
}

/** The format with its reader: a .nwc or .nwd as its MeshFile of parts. */
export const navisworks: FormatLib<MeshFile> = {
  ...navisworksSpec,
  read: (bytes, options) => navisworksModel(bytes, options?.name ?? ""),
};
