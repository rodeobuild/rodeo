// The file's own size in a .vwx header (u32 big-endian at +0x54), and from where on it can't be relied on.
//
// Vectorworks writes the size there in each of the 387 public files seen and in a private sample of 1.7 GB. In a file of
// 3.2 GB (known only from what the reader said of it) the field held less than 0.05 MB, most likely 0: past what a signed
// 32-bit number holds, Vectorworks doesn't keep the size there. No other field of the header, nor any in the settings block,
// holds the size in a smaller file, so there is nowhere else to look for it.

/** a header is held to its file size below this; a file this big or bigger may not have its size there */
export const SIZE_KEPT_BELOW = 2 ** 31;

/** What the header of a file `size` bytes long has at +0x54: its size, or 0 for one of SIZE_KEPT_BELOW or more, as Vectorworks leaves it as far as is known. */
export function sizeField(size: number): number {
  return size < SIZE_KEPT_BELOW ? size : 0;
}
