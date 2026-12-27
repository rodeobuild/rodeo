// The size and time of a drawing's file as the drawing last saw them: when it was opened, or when Rodeo last
// wrote it. Save compares them with the file now, so a file another program changed since is not written
// over without a word (app.ts save).

export interface FileStamp {
  readonly size: number;
  readonly modified: number;
}

/** The stamp of a file as the browser or the desktop app reads it. */
export function stampOf(file: { readonly size: number; readonly lastModified: number }): FileStamp {
  return { size: file.size, modified: file.lastModified };
}

/** Whether the file now differs from the one seen. Nothing is said when either side is unknown. */
export function changedSince(seen: FileStamp | null, now: { readonly size: number; readonly lastModified: number } | null): boolean {
  if (!seen || !now) return false;
  return now.size !== seen.size || now.lastModified !== seen.modified;
}
