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

// The Encoding standard's windows-1252 for the bytes 0x80 to 0x9f; every other byte is its own code point.
const CP1252_HIGH = [
  0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178,
];

/**
 * Bytes as windows-1252: what browsers' `new TextDecoder("latin1")` and `new TextDecoder("windows-1252")` give.
 * Node's TextDecoder gives the raw Latin-1 control characters for 0x80 to 0x9f instead, so readers use this to give the
 * same text everywhere.
 */
export function decodeLatin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 4096) {
    const n = Math.min(4096, bytes.length - i);
    const codes = new Array<number>(n);
    for (let k = 0; k < n; k++) {
      const b = bytes[i + k]!;
      codes[k] = b >= 0x80 && b < 0xa0 ? CP1252_HIGH[b - 0x80]! : b;
    }
    out += String.fromCharCode(...codes);
  }
  return out;
}
