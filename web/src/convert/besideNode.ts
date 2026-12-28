// The files beside an input on the disk, for the command line and the local MCP server.

import { readFile, readdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

/** The largest file read beside an input. */
const TWO_GB = 2 ** 31;

/** A folder beside a model that its pictures, buffers or layers are usually kept in ("textures", "scene_images", "maps"). */
const KEPT_IN = /tex|image|img|map|mat|asset|media|pic|buffer|layer|part|resource|source/i;

/**
 * The files beside the input that a drawing or model may name (a picture, a buffer, a material library, a USD layer), by
 * name, matched without case as the editor matches dropped files: in its own folder, else in one there that such files
 * are kept in.
 */
export function siblingOf(path: string): (name: string) => Promise<Uint8Array | null> {
  const folder = dirname(path);
  let listing: Promise<ReadonlyMap<string, string>> | null = null;
  return async (name) => {
    if (!/\.(png|jpe?g|gif|bmp|webp|ktx2|tga|tiff?|bin|mtl|wrl|x3dv?|usd[ac]?)$/i.test(name)) return null;
    listing ??= filesAround(folder);
    const at = (await listing).get(name.toUpperCase());
    if (!at) return null;
    const info = await stat(at).catch(() => null);
    return info?.isFile() && info.size < TWO_GB ? plain(await readFile(at)) : null;
  };
}

/** Where each file of a folder and of its folders of pictures is, by its name in upper case; one in the folder itself comes first. */
async function filesAround(folder: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const inside: string[] = [];
  const add = async (dir: string, deeper: boolean): Promise<void> => {
    for (const f of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (f.isDirectory()) {
        if (deeper && KEPT_IN.test(f.name)) inside.push(join(dir, f.name));
      } else if (!out.has(f.name.toUpperCase())) out.set(f.name.toUpperCase(), join(dir, f.name));
    }
  };
  await add(folder, true);
  for (const dir of inside.sort()) await add(dir, false);
  return out;
}

/**
 * A file's bytes as a plain Uint8Array over Node's Buffer, as a browser gives a reader: a Buffer's slice is a view, not a
 * copy, so a reader that slices bytes and writes into the slice would change the file's own bytes.
 */
export function plain(b: Buffer): Uint8Array {
  return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
}
