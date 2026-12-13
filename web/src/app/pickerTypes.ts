// What a browser's file picker (showOpenFilePicker, showSaveFilePicker) takes as a file type.
// The picker refuses the whole call, with a TypeError, when one extension in one type breaks its
// rules, so a single odd extension (Alibre's ".ad_prt") stops File > Open for every format. The
// lists pass through pickerSafe on their way to the picker; an <input>'s accept and the desktop
// app's dialog have no such rules and keep every extension.

export interface FilePickerType {
  description?: string;
  accept: Record<string, string[]>;
}

/**
 * Whether the picker takes `extension` (with its dot): a dot, then up to 15 letters, digits, "+"
 * or ".", not ending in a dot. The File System Access rules, as Chromium applies them.
 */
export function pickerTakes(extension: string): boolean {
  return extension.length >= 2 && extension.length <= 16 && /^\.[A-Za-z0-9+.]*[A-Za-z0-9+]$/.test(extension);
}

/**
 * `types` as the picker takes them: extensions it would refuse are left out, and so is a MIME
 * type or a file type left with none. Files of a left-out extension are still picked under the
 * picker's own "All files".
 */
export function pickerSafe(types: readonly FilePickerType[]): FilePickerType[] {
  const safe: FilePickerType[] = [];
  for (const type of types) {
    const accept: Record<string, string[]> = {};
    for (const [mime, extensions] of Object.entries(type.accept)) {
      const kept = extensions.filter(pickerTakes);
      if (kept.length > 0) accept[mime] = kept;
    }
    if (Object.keys(accept).length > 0) safe.push({ ...type, accept });
  }
  return safe;
}
