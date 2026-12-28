// What glTF is (the Khronos Group's 3D transmission format, as .glb or .gltf), without its reader: its extensions, its
// versions with how far this package reads and writes each, and how its files are told apart. Rodeo's format table and
// version ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const gltfSpec: FormatSpec = {
  id: "glb",
  name: "glTF",
  long: "glTF binary",
  extensions: ["glb", "gltf"],
  mime: "model/gltf-binary",
  versions: [versionRow("1.0", "glTF 1.0", 2015, '"version": "1.0"', "yes", "no", "brought up to 2.0 as it opens: meshes, colours, pictures and cameras; its shaders and animations are left out"), versionRow("2.0", "glTF 2.0", 2017, '"version": "2.0"', "yes", "part")],
  writes: "2.0",
  // a .glb's magic, or a .gltf whose asset says 2.x (a 3D Tiles tileset's asset says 1.0 or 1.1)
  detect: (bytes) => head(bytes, 4) === "glTF" || /"asset"\s*:\s*\{[^{}]*"version"\s*:\s*"2\.\d+"/.test(head(bytes, 4096)),
};
