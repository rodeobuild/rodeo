// The files each open drawing came from (File › Open, File › Import of a file that isn't a Vectorworks
// drawing), kept with the drawing: a .rodeo file holds them byte for byte (rodeoOut.ts), and Save or Export
// in one of their formats writes the kept file back as it was when nothing has changed (app.ts). A source
// is kept as the browser gave it: a File read again when it is needed, or a slice of a .rodeo file, never
// copied into memory up front. Its `edited` flag turns on at the drawing's first edit step (watchEdits).

import type { EditSession } from "@rodeo.build/vwx";
import type { RodeoRole } from "@rodeo.build/vwx/rodeoFile";

/** A file a drawing came from, and what Rodeo needs to write it back. */
export interface DrawingSource {
  /** "s1", "s2"…: unique in the drawing */
  readonly id: string;
  /** its own file name */
  readonly name: string;
  /** the converter's id for its format (convert/formats.ts), or "" */
  readonly format: string;
  /** `opened` (the drawing was made by opening it) or `imported` (it came into a drawing already open) */
  readonly role: RodeoRole;
  /** when it came in, ISO 8601 */
  readonly at: string;
  /** whether the drawing has changed since it came in (any edit, undone or not) */
  edited: boolean;
  /** the file's bytes, as the browser gave them */
  blob: Blob;
  /** what an exporter needs beyond the file to write it back, as JSON values ("rhino-prints") */
  readonly extras: Record<string, unknown>;
}

/** A file to keep with a drawing. */
export interface NewSource {
  readonly name: string;
  readonly format: string;
  readonly role: RodeoRole;
  readonly blob: Blob;
  readonly extras?: Record<string, unknown>;
  /** when it came in; now by default */
  readonly at?: string;
}

const sources = new WeakMap<EditSession, DrawingSource[]>();
const watched = new WeakSet<EditSession>();

/** The files kept with `session`'s drawing, in the order they came in. */
export function sourcesOf(session: EditSession): readonly DrawingSource[] {
  return sources.get(session) ?? [];
}

/** Keeps `file` with `session`'s drawing, unchanged so far, under the next id ("s1", "s2"…). */
export function keepSource(session: EditSession, file: NewSource): DrawingSource {
  const list = sources.get(session) ?? [];
  sources.set(session, list);
  const next = 1 + Math.max(0, ...list.map((s) => Number(s.id.slice(1)) || 0));
  const source: DrawingSource = {
    id: `s${next}`,
    name: file.name,
    format: file.format,
    role: file.role,
    at: file.at ?? new Date().toISOString(),
    edited: false,
    blob: file.blob,
    extras: { ...(file.extras ?? {}) },
  };
  list.push(source);
  return source;
}

/** Puts back the sources a .rodeo file kept, with their ids, edited flags and extras, as they were read. */
export function restoreSources(session: EditSession, restored: readonly DrawingSource[]): void {
  sources.set(session, [...restored]);
}

/** A source's bytes now come from `blob`: a save moved the drawing's files to another file. */
export function replaceSourceBlob(session: EditSession, id: string, blob: Blob): void {
  const source = sourcesOf(session).find((s) => s.id === id);
  if (source) source.blob = blob;
}

/** Lets go of the sources with these ids (files that can't be read any more). */
export function dropSources(session: EditSession, ids: readonly string[]): void {
  const list = sources.get(session);
  if (list) sources.set(session, list.filter((s) => !ids.includes(s.id)));
}

/**
 * Marks every source of `session` edited at the drawing's first edit step after this call (and then stops
 * listening). Called once the drawing has opened, or after a file was kept as it came in.
 */
export function watchEdits(session: EditSession): void {
  if (watched.has(session)) return;
  watched.add(session);
  const off = session.onStep(() => {
    off();
    for (const source of sourcesOf(session)) source.edited = true;
  });
}

/** The kept file in `format` that was opened and not changed since: what Save or Export writes as it is. */
export function unchangedSource(session: EditSession, format: string): DrawingSource | undefined {
  return sourcesOf(session).find((s) => s.role === "opened" && !s.edited && s.format === format);
}
