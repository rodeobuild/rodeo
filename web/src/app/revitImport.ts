// A Revit model made into a Rodeo drawing: what rvt-rs reads (packages/rvt/src/rvtModel.ts) turned into a
// building model (packages/rvt/src/rvtBuilding.ts) and written into a blank drawing in the project's units
// (buildingWrite.ts), handed back as a .vwx file's bytes. No DOM, so the worker that runs a whole
// import off the page (revitImport.worker.ts, started by revitFile.ts) and the checks share it.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { readCompoundFile } from "@rodeo.build/codecs";
import { revitBuilding } from "@rodeo.build/rvt/rvtBuilding";
import type { RvtRead } from "@rodeo.build/rvt/rvtModel";
import { type GridFile, type GridParameterReader, gridsOfFile } from "@rodeo.build/rvt/rvtRecordGrids";
import { type LevelFile, type LevelParameterReader, levelsOfFile } from "@rodeo.build/rvt/rvtRecordLevels";
import { type ClassIdsReader, classIdsOfFile, type RecordClassIds } from "@rodeo.build/rvt/rvtClassIds";
import { type BuildingWritten, writeBuilding } from "./buildingWrite.ts";

export interface RevitDrawing {
  /** the drawing, as a .vwx file */
  bytes: Uint8Array;
  /** the project's name, or the file's */
  name: string;
  units: "mm" | "ftin";
  written: BuildingWritten;
  /** what was left out, by kind, with how many */
  skipped: Record<string, number>;
  /** what was approximated */
  notes: string[];
  /** what the reader says of its own read, for a report (readerFacts) */
  reader: ReaderFacts;
}

/** Counts and codes a report can carry: never a name or a text from the model. */
export type ReaderFacts = Readonly<Record<string, string | number>>;

/**
 * What rvt-rs says of its own read of a file: the release, how far it supports it, and how many of the file's element
 * records reached each stage. When a file opens with nothing but levels, these say where its elements were lost without
 * the file having to be sent. Only numbers and rvt-rs's own codes: the diagnostics' sample names are the model's.
 */
export function readerFacts(read: RvtRead): ReaderFacts {
  type Counts = Record<string, unknown>;
  const d = read.diagnostics as { input?: Counts; decoded?: Counts; skipped?: { reason: string; count: number }[] } | undefined;
  const stages = d?.decoded?.element_record_stages as (Counts & { total?: Counts }) | undefined;
  const support = d?.input?.release_support as Counts | undefined;
  const facts: Record<string, string | number> = {};
  const put = (name: string, value: unknown): void => {
    if (typeof value === "number" && value !== 0) facts[name] = value;
    else if (typeof value === "string" && /^[\w.()+-]{1,60}$/.test(value)) facts[name] = value;
  };
  put("revit", d?.input?.revit_version);
  put("build", d?.input?.build);
  put("support", support?.status);
  put("streams", d?.input?.stream_count);
  put("layout", stages?.layout_release);
  for (const [name, value] of Object.entries(stages?.total ?? {})) put(name, value);
  put("stoppedAt", stages?.stopped_at);
  for (const s of (d?.skipped ?? []).slice(0, 6)) put(`skipped ${s.reason}`.replace(/ /g, "."), s.count);
  put("entities", read.model.entities.length);
  put("storeys", read.model.building_storeys.length);
  return facts;
}

/**
 * What the worker is sent and answers. `plain` asks for the read without drawing every boxed element
 * from its saved mesh (readPlainWith), after a full read trapped.
 */
export type RevitRequest = { bytes: Uint8Array; name: string; plain?: boolean; modules?: Record<string, WebAssembly.Module> };
/** the grids, sent to the worker by the page once its grids worker (revitGrids.worker.ts) has read them */
/** the grids, and the Grid and Level census they were read from (revitCensus), so the levels need not read the census again */
export type RevitGridsMessage = { type: "grids"; grids: GridFile | undefined; census?: RecordClassIds };
export type RevitReply =
  | { type: "progress"; step: string }
  | { type: "done"; drawing: RevitDrawing }
  /** after "done": the drawing again with `count` more elements drawn in full, or null when none were */
  | { type: "detail"; drawing: RevitDrawing | null; count: number }
  /** `trapped`: the reader stopped on a fault (out of memory), so a plain read in a new worker may still work; `memoryMb`: the reader's memory then, for the report */
  | { type: "error"; message: string; trapped?: boolean; memoryMb?: number };

/**
 * The drawing of the Revit model `read` from the file `fileName`; `progress` hears each step. `grids` and `levels`
 * are the file's records read by revitGrids and revitLevels (rvt-rs gives neither on the 2016 to 2027 samples). `ifc`
 * gives the model's IFC text (rvt-rs's modelToIfcStep), asked for only when a wall drawn as a body has a door or window
 * with no hole in it: its hole is cut to the IFC opening's outline (rvtOpenings.ts), else to the door's own box.
 */
export function revitDrawing(read: RvtRead, fileName: string, progress?: (step: string) => void, grids?: GridFile, levels?: LevelFile, ifc?: () => string): RevitDrawing {
  progress?.("Sorting the elements");
  const model = revitBuilding(read, fileName, grids, levels, ifc);
  const s = openVwx(blankDrawing(model.units));
  const written = writeBuilding(s, model, progress);
  progress?.("Saving the drawing");
  return { bytes: s.doc.toBytes(), name: model.name, units: model.units, written, skipped: model.skipped, notes: model.notes, reader: readerFacts(read) };
}

/**
 * The census of the Grid and Level records of the Revit file `bytes` (rvtClassIds.ts), read once for both the grids and the
 * levels, or undefined when it can't be read (each then reads its own, and gives up the same way).
 */
export function revitCensus(rvt: ClassIdsReader, bytes: Uint8Array): RecordClassIds | undefined {
  try {
    return classIdsOfFile(rvt, bytes, ["Grid", "Level"]);
  } catch {
    return undefined;
  }
}

/**
 * The levels of the Revit file `bytes` (rvtRecordLevels.ts), read from their records since rvt-rs gives none on the
 * 2016 to 2027 samples, or undefined when they can't be read: the storeys are then rvt-rs's or one "Level 1".
 */
export function revitLevels(rvt: LevelParameterReader, bytes: Uint8Array, progress?: (step: string) => void, census?: RecordClassIds): LevelFile | undefined {
  progress?.("Reading the levels");
  try {
    return levelsOfFile(rvt, bytes, readCompoundFile, undefined, census);
  } catch {
    return undefined;
  }
}

/**
 * The grids of the Revit file `bytes` (rvtRecordGrids.ts), read from its records since rvt-rs gives none, or
 * undefined when they can't be read: the drawing is made without them then. `census` is revitCensus's, when the caller has it.
 */
export function revitGrids(rvt: GridParameterReader, bytes: Uint8Array, progress?: (step: string) => void, census?: RecordClassIds): GridFile | undefined {
  progress?.("Reading the grids");
  try {
    return gridsOfFile(rvt, bytes, readCompoundFile, undefined, census);
  } catch {
    return undefined;
  }
}
