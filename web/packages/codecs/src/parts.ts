// Text files kept as pieces rather than one string. V8 refuses a string past about 512 MB, so a big
// drawing's text is built in pieces of about 16 MB: each piece is encoded or given to a Blob on its
// own, and the whole file is never one string in memory.

/** About the most characters one piece of a file's text holds. */
const PART_CHARS = 16 * 1024 * 1024;

/** Pieces whose concatenation is `lines.join(sep)`, each about PART_CHARS long at most (a longer line is a piece of its own). */
export function joinParts(lines: readonly string[], sep = "\n"): string[] {
  const parts: string[] = [];
  let from = 0;
  let chars = 0;
  for (let i = 0; i < lines.length; i++) {
    chars += lines[i].length + sep.length;
    if (chars >= PART_CHARS || i === lines.length - 1) {
      const last = i === lines.length - 1;
      parts.push(lines.slice(from, i + 1).join(sep) + (last ? "" : sep));
      from = i + 1;
      chars = 0;
    }
  }
  return parts;
}

/**
 * A file's lines gathered into pieces as they are written, each line ended by a newline, so a big file is never an
 * array of millions of line strings as well as its pieces: only the piece being filled is held as lines. With a `sink`,
 * each piece is handed to it as it fills and none are kept.
 */
export class PartsWriter {
  private readonly out: string[] = [];
  private buf: string[] = [];
  private chars = 0;
  constructor(private readonly sink?: (piece: string) => void) {}
  line(s: string): void {
    this.buf.push(s);
    this.chars += s.length + 1;
    if (this.chars >= PART_CHARS) this.flush();
  }
  private flush(): void {
    if (!this.buf.length) return;
    this.buf.push("");
    const piece = this.buf.join("\n");
    this.buf = [];
    this.chars = 0;
    if (this.sink) this.sink(piece);
    else this.out.push(piece);
  }
  /** The pieces, the last one ended too (none where a sink took them). */
  done(): string[] {
    this.flush();
    return this.out;
  }
}

/** The UTF-8 bytes of the pieces joined: each piece is encoded, the lengths summed, then copied into one array. */
export function encodePartsTs(parts: readonly string[]): Uint8Array {
  const encoder = new TextEncoder();
  const encoded = parts.map((part) => encoder.encode(part));
  let total = 0;
  for (const bytes of encoded) total += bytes.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const bytes of encoded) {
    out.set(bytes, at);
    at += bytes.length;
  }
  return out;
}

/** A browser Blob of the pieces joined, which takes the strings as they are and makes no string of the whole. */
export function partsBlob(parts: readonly string[], type: string): Blob {
  return new Blob(parts as BlobPart[], { type });
}
