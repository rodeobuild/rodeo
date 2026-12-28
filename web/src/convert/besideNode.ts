// The files beside an input on the disk, for the command line and the local MCP server.

import { readFile, readdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

/** The largest file read beside an input. */
const TWO_GB = 2 ** 31;

/** The files beside the input that a drawing or model may name (a picture, a buffer, a material library), by name, matched without case as the editor matches dropped files. */
export function siblingOf(path: string): (name: string) => Promise<Uint8Array | null> {
  let names: Promise<readonly string[]> | null = null;
  return async (name) => {
    if (!/\.(png|jpe?g|gif|bmp|webp|ktx2|tga|tiff?|bin|mtl|wrl|x3dv?)$/i.test(name)) return null;
    names ??= readdir(dirname(path)).catch(() => []);
    const found = (await names).find((n) => n.toUpperCase() === name.toUpperCase());
    if (!found) return null;
    const at = join(dirname(path), found);
    const info = await stat(at).catch(() => null);
    return info?.isFile() && info.size < TWO_GB ? plain(await readFile(at)) : null;
  };
}

/**
 * A file's bytes as a plain Uint8Array over Node's Buffer, as a browser gives a reader: a Buffer's slice is a view, not a
 * copy, so a reader that slices bytes and writes into the slice would change the file's own bytes.
 */
export function plain(b: Buffer): Uint8Array {
  return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
}
