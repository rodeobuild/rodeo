// The files a model names that lie beside it: a .gltf's buffers and pictures, an .obj's .mtl and the pictures that
// names, the pictures of a 3DS, Collada, PLY, AC3D, DirectX, MilkShape, LightWave or VRML model. The editor is given
// every file picked or dropped with a model; the converter and the command line have only a way to ask for one by name,
// so the names are found in the file itself.

/** The formats whose readers take files beside the model (src/app/meshReaders.ts says which), and never a zip or a .glb. */
const TAKES = new Set(["obj", "glb", "3ds", "dae", "ply", "ac", "x", "ms3d", "lwo", "wrl"]);
/** What such a file is called: a library, a buffer or a picture. */
const NAMED = /\.(bin|mtl|png|jpe?g|gif|webp|ktx2|bmp|tga|tiff?|wrl|x3dv?)(?![A-Za-z0-9])/gi;
/** The longest name looked for. */
const LONGEST = 200;
/** What can't be in a name as files give it, so what comes before it is left out. */
const ENDS = /["'<>|*?:=/\\\x00-\x1f\x7f]/;

/**
 * The files `bytes` (a model read as `format`) names and `sibling` finds, by their names in lower case, as the readers
 * look them up; a library's own pictures too. Empty when there is nothing to ask for.
 */
export async function filesNamed(format: string, bytes: Uint8Array, sibling: ((name: string) => Promise<Uint8Array | null>) | undefined): Promise<Map<string, Uint8Array>> {
  const found = new Map<string, Uint8Array>();
  if (!sibling || !TAKES.has(format) || (bytes[0] === 0x50 && bytes[1] === 0x4b) || (bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46)) return found;
  const asked = new Set<string>();
  const look = async (from: Uint8Array): Promise<void> => {
    for (const names of namesIn(from)) {
      for (const name of names) {
        const key = name.toLowerCase();
        if (asked.has(key)) {
          if (found.has(key)) break;
          continue;
        }
        asked.add(key);
        const file = await sibling(name);
        if (!file) continue;
        found.set(key, file);
        if (key.endsWith(".mtl")) await look(file);
        break;
      }
    }
  };
  await look(bytes);
  return found;
}

/**
 * Each place the bytes name a file, as the names it could be: the longest first, then without its first words, for a
 * name with spaces in it follows a keyword ("map_Kd old brick.png"). Escapes (%20, "\ ") are undone.
 */
function* namesIn(bytes: Uint8Array): Generator<string[]> {
  const decoder = new TextDecoder();
  const SLICE = 4 * 1024 * 1024;
  for (let at = 0; at < bytes.length; at += SLICE) {
    // the slices overlap by a name's length, so one across their edge is whole in the second
    const text = decoder.decode(bytes.subarray(Math.max(0, at - LONGEST - 8), at + SLICE));
    for (const m of text.matchAll(NAMED)) {
      const end = m.index + m[0].length;
      let line = text.slice(Math.max(0, m.index - LONGEST), end).replace(/\\ /g, " ");
      for (let i = line.length - 1; i >= 0; i--) {
        if (ENDS.test(line[i]!)) {
          line = line.slice(i + 1);
          break;
        }
      }
      const names: string[] = [];
      for (let from = 0; from >= 0 && names.length < 8; ) {
        const name = decoded(line.slice(from).trim());
        if (name.lastIndexOf(".") > 0 && !names.includes(name)) names.push(name);
        const space = line.indexOf(" ", from);
        from = space < 0 ? -1 : space + 1;
      }
      if (names.length) yield names;
    }
  }
}

/** A name with its %20s undone, or as it is written when they don't decode; its folders left out. */
function decoded(name: string): string {
  let out = name;
  try {
    out = decodeURIComponent(name);
  } catch {
    // a malformed escape is taken as written
  }
  return out.split(/[\\/]/).pop()!.trim();
}
