// The version an export is written in: the choices a format offers (convert/versions.ts), the one
// last picked, kept per format, and the small dialog that asks for it. Export commands that already
// have a dialog of their own (PDF, STEP) put versionField in it instead.

import { defaultWrite, versionsOf, writeVersions } from "../convert/versions.ts";
import { VWX_EXPORT_YEARS } from "../core/yearExport.ts";
import { toast } from "./toast.ts";
import { toolPrefs, type PrefField } from "./toolPrefs.ts";

const KEY = "openvwx.export.version.";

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

/** A "Version" choice of the versions `format` is written in, newest first, or null when it has one version or none. */
export function versionField(format: string, key = "version"): PrefField | null {
  const offered = writeVersions(format);
  if (offered.length < 2) return null;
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
 * the version's id, at once and without asking when the format has only one, or null when cancelled.
 */
export async function askVersion(format: string, title: string): Promise<string | undefined | null> {
  const field = versionField(format);
  if (!field) return defaultWrite(format);
  const picked = await toolPrefs(title, [field]);
  if (!picked) return null;
  const version = picked.choice("version");
  keepVersion(format, version);
  return version;
}

/**
 * Asks which Vectorworks year to write the drawing for: the years Rodeo writes that are older than
 * the drawing's own (`year`, or null when it can't be told), newest first. Resolves with the year,
 * or null when cancelled or when there is no older year to write, which a message says.
 */
export async function askVwxYear(year: number | null): Promise<number | null> {
  const years = VWX_EXPORT_YEARS.filter((y) => year === null || y < year).sort((a, b) => b - a);
  if (years.length === 0) {
    toast(year === null ? "Rodeo can't tell which Vectorworks this drawing is for." : `This drawing already opens in Vectorworks ${year} and newer, the oldest Rodeo writes for.`, "info");
    return null;
  }
  const kept = Number(lastVersion("vwx"));
  const picked = await toolPrefs("Export Vectorworks", [
    {
      kind: "choice",
      key: "version",
      label: "For",
      wide: true,
      value: String(years.includes(kept) ? kept : years[0]),
      options: years.map((y) => ({ value: String(y), label: `Vectorworks ${y}` })),
    },
  ]);
  if (!picked) return null;
  keepVersion("vwx", picked.choice("version"));
  return Number(picked.choice("version"));
}

/** The format's display name in the ledger ("AutoCAD DXF"), for a message. */
export function formatName(format: string): string {
  return versionsOf(format)?.name ?? format;
}
