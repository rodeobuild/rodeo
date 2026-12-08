// The version an export is written in: the choices a format offers (convert/versions.ts), the one
// last picked, kept per format, and the small dialog that asks for it. Export commands that already
// have a dialog of their own (PDF, STEP) put versionField in it instead. The version a file was last
// written in by Save As or Save a Copy As is kept per file handle (fileVersion), so Save over it writes
// the same version.

import { defaultWrite, versionsOf, writeVersions } from "../convert/versions.ts";
import { VWX_EXPORT_YEARS } from "@rodeo.build/vwx/yearExport";
// the dialog loads on first use, so this module (and its check) runs without the DOM
import type { PrefField } from "./toolPrefs.ts";

const KEY = "openvwx.export.version.";

/** Rodeo's own format is never asked about: it writes one file, the drawing and its sources. */
const NEVER_ASKED = new Set(["rodeo"]);

/** The version last picked for `format` when Rodeo still writes it, else the format's default. */
export function lastVersion(format: string): string | undefined {
  const offered = writeVersions(format);
  let kept: string | null = null;
  try {
    kept = localStorage.getItem(KEY + format);
  } catch {
    // storage is off: the default
  }
  return offered.some((v) => v.id === kept) ? (kept ?? undefined) : defaultWrite(format);
}

/** Keeps `version` as the one last picked for `format`. */
export function keepVersion(format: string, version: string): void {
  try {
    localStorage.setItem(KEY + format, version);
  } catch {
    // storage is off: nothing is kept
  }
}

/**
 * A "Version" choice of the versions `format` is written in, newest first. A format with one version
 * gets a choice with that one option (the dialog shows it, disabled). Null for a format that writes no
 * version: one whose only version is named by the format itself (OBJ, EMF, Shapefile, USDZ), and Rodeo's own.
 */
export function versionField(format: string, key = "version"): PrefField | null {
  if (NEVER_ASKED.has(format)) return null;
  const offered = writeVersions(format);
  if (offered.length === 0 || (offered.length === 1 && offered[0].id === format)) return null;
  return {
    kind: "choice",
    key,
    label: "Version",
    wide: true,
    value: lastVersion(format) ?? offered[0].id,
    options: offered.map((v) => ({ value: v.id, label: v.name })),
  };
}

/**
 * Asks which version of `format` to write, in a dialog titled `title` ("Export DXF"). Resolves with
 * the version's id, at once and without asking when the format has no version to ask (defaultWrite), or
 * null when cancelled.
 */
export async function askVersion(format: string, title: string): Promise<string | undefined | null> {
  const field = versionField(format);
  if (!field) return defaultWrite(format);
  const { toolPrefs } = await import("./toolPrefs.ts");
  const picked = await toolPrefs(title, [field]);
  if (!picked) return null;
  const version = picked.choice("version");
  keepVersion(format, version);
  return version;
}

/** The Vectorworks years offered for a drawing whose own year is `own`: its own, then every older one Rodeo writes, newest first. */
export function vwxYearsFor(own: number): number[] {
  return [own, ...VWX_EXPORT_YEARS.filter((y) => y < own)].sort((a, b) => b - a);
}

/**
 * Asks which Vectorworks year to write the drawing for (dialog titled `title`): the drawing's own year
 * (`own`) and every older year Rodeo writes, newest first, the own year the default. Resolves with the
 * year picked; the own year writes the drawing as it is. Resolves null, with no dialog, when `own` isn't
 * known: the drawing is then written as it is. Resolves "cancel" when the dialog is cancelled.
 */
export async function askVwxYear(own: number | null, title = "Export Vectorworks"): Promise<number | null | "cancel"> {
  if (own === null) return null;
  const { toolPrefs } = await import("./toolPrefs.ts");
  const picked = await toolPrefs(title, [
    {
      kind: "choice",
      key: "version",
      label: "Version",
      wide: true,
      value: String(own),
      options: vwxYearsFor(own).map((y) => ({ value: String(y), label: `Vectorworks ${y}` })),
    },
  ]);
  if (!picked) return "cancel";
  return Number(picked.choice("version"));
}

/** The version a file was last written in by Save As or Save a Copy As, kept per handle. */
const fileVersions = new WeakMap<FileSystemFileHandle, string>();

/** The version `handle`'s file was last written in, or undefined when it was not written here. */
export function fileVersion(handle: FileSystemFileHandle): string | undefined {
  return fileVersions.get(handle);
}

/** Keeps `version` as the one `handle`'s file is written in by Save over it. */
export function keepFileVersion(handle: FileSystemFileHandle, version: string): void {
  fileVersions.set(handle, version);
}

/** The format's display name in the ledger ("AutoCAD DXF"), for a message. */
export function formatName(format: string): string {
  return versionsOf(format)?.name ?? format;
}
