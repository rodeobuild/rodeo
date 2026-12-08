// Small helpers the readers share for a file's text and the files picked with it.

/** A file's base name in lower case, its folder stripped, with either slash: the key a file is found by. */
export function baseKey(path: string): string {
  return (path.split(/[\\/]/).pop() ?? "").toLowerCase();
}

/** The text of a text file: UTF-8, or UTF-16 when a byte order mark says so (some exporters write it). */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder().decode(bytes);
}
