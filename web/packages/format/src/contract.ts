// The contract every format package keeps. A package's `info` module exports a FormatSpec: what the format is, how its
// files are told apart, and every version of it with how far the package reads and writes each. Its main module
// exports a FormatLib: the same spec with the functions that read and write the format. Rodeo's converter, editor
// and command line find a format's reader, writer and versions through them, and so can any program using a package
// on its own. The spec is kept in its own module so a program can list formats without loading their readers.

import type { MeshModel } from "./mesh.ts";
import type { Model3D } from "./scene.ts";

/**
 * How far a version is supported in one direction:
 *   yes       it works, and was checked with a real file of that version (reading) or by a reader
 *             that is not the package's own (writing)
 *   part      it works with known gaps, or was checked only against the package's own reader
 *   untested  it should work as its neighbours do, but no file of that version has been tried
 *   no        not supported yet
 */
export type Support = "yes" | "part" | "untested" | "no";

/** One version of a format. */
export interface VersionRow {
  /** what a program asks a writer for (WriteOptions.version): "2000", "ap214", "binary"; unique within its format */
  readonly id: string;
  /** as people call it: "AutoCAD 2000 to 2002" */
  readonly name: string;
  /** what the file itself says, where a reader can tell: "AC1015", "IFC2X3", "format ascii 1.0" */
  readonly marker?: string;
  /** the year it came out */
  readonly year?: number;
  readonly read: Support;
  readonly write: Support;
  /** what is missing, or how it was checked; a plain sentence without a full stop */
  readonly note?: string;
}

/** A VersionRow from its fields in the order the version ledgers write them. */
export function versionRow(id: string, name: string, year: number | undefined, marker: string | undefined, read: Support, write: Support, note?: string): VersionRow {
  return {
    id,
    name,
    ...(year === undefined ? {} : { year }),
    ...(marker === undefined ? {} : { marker }),
    read,
    write,
    ...(note === undefined ? {} : { note }),
  };
}

/** What a format is, without its reader or writer. */
export interface FormatSpec {
  /** the format's short id, as Rodeo's converter names it: "ply", "ac", "x" */
  readonly id: string;
  /** its short name: "PLY", "AC3D" */
  readonly name: string;
  /** a longer one: "PLY polygon file" */
  readonly long: string;
  /** the extensions its files take, without the dot, in lower case, the usual one first */
  readonly extensions: readonly string[];
  readonly mime: string;
  /** every version of the format the package knows of, oldest first, with how far it reads and writes each */
  readonly versions: readonly VersionRow[];
  /** the version written when none is asked for; absent when the package doesn't write the format */
  readonly writes?: string;
  /** whether these bytes, a file's first bytes or all of it, are a file of this format by what they start with */
  detect(bytes: Uint8Array): boolean;
}

/** What a reader is given besides the file's bytes. */
export interface ReadOptions {
  /** the file's name: some readers name the model, or look for its pictures, by it */
  readonly name?: string;
  /** the files picked with it (its pictures, its material libraries), keyed by baseKey of their names */
  readonly files?: ReadonlyMap<string, Uint8Array>;
}

/** What a writer is given besides the model. */
export interface WriteOptions {
  /** the id of one of the spec's versions that the package writes; left out, the spec's `writes` */
  readonly version?: string;
}

/** A format's spec with the functions that read and write it. */
export interface FormatLib<Read = MeshModel, Write = Model3D> extends FormatSpec {
  /** the file read; throws with a plain sentence when it can't be */
  read?(bytes: Uint8Array, options?: ReadOptions): Read;
  /** the file the model makes, in `options.version` */
  write?(model: Write, options?: WriteOptions): Uint8Array;
}

/** The bytes from `at` as Latin-1 text, `length` of them at most: for telling a file by its first words. */
export function head(bytes: Uint8Array, length: number, at = 0): string {
  let s = "";
  const end = Math.min(bytes.length, at + length);
  for (let i = at; i < end; i++) s += String.fromCharCode(bytes[i]!);
  return s;
}
