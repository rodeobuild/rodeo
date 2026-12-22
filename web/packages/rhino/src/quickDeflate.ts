// rhino3dm deflates every mesh it writes at zlib's slowest level (9, which is fixed in openNURBS and has no setting): most of
// the time of a big .3dm export. zlib keeps what each level does in one table of ten rows (deflate.c's configuration_table), so
// level 9's row is given level 6's numbers, zlib's own default. The file is as valid and about a third of a percent bigger.
// Measured 2026-12-22 on a 344,000-record IFC house: 5.2 s to 1.8 s, 7.50 MB to 7.52 MB.

/** zlib's levels 4 to 9: four 16-bit numbers (good, lazy, nice, chain), then the function that does it (its index, any number). */
const ROWS: readonly (readonly number[])[] = [
  [4, 4, 16, 16],
  [8, 16, 32, 32],
  [8, 16, 128, 128],
  [8, 32, 128, 256],
  [32, 128, 258, 1024],
  [32, 258, 258, 4096],
];
/** A row's bytes: the four numbers and a 32-bit function index. */
const ROW = 12;
const DEFAULT_LEVEL = 2;

/** Where the table's level 4 row starts in rhino3dm's WebAssembly, or -1 when the table isn't there exactly once. */
function tableAt(wasm: Uint8Array): number {
  const view = new DataView(wasm.buffer, wasm.byteOffset, wasm.byteLength);
  let found = -1;
  for (let at = wasm.indexOf(4); at >= 0 && at + ROWS.length * ROW <= wasm.length; at = wasm.indexOf(4, at + 1)) {
    if (!ROWS.every((row, r) => row.every((v, k) => view.getUint16(at + r * ROW + 2 * k, true) === v))) continue;
    if (found >= 0) return -1;
    found = at;
  }
  return found;
}

/**
 * Makes rhino3dm write as fast as zlib's default level, in place, before it is started (its `wasmBinary` option). False when the
 * module has no such table, a later rhino3dm say: it is left as it was, and writes as it always did.
 */
export function quickDeflate(wasm: Uint8Array): boolean {
  const at = tableAt(wasm);
  if (at < 0) return false;
  const level6 = at + DEFAULT_LEVEL * ROW;
  // the numbers alone: both rows' function is deflate_slow already
  wasm.copyWithin(at + (ROWS.length - 1) * ROW, level6, level6 + 8);
  return true;
}
