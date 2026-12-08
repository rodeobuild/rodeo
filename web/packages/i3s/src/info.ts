// What I3S (the Esri Indexed 3D Scene Layer, packed as a .slpk, a zip of its store) is, without its reader: its extension,
// its versions with how far this package reads each, and how its files are told apart. Rodeo's format table and version
// ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** Whether a zip archive names an I3S layer's index in its first or last 64 KB (3dSceneLayer.json.gz or the node index). */
function zipWithI3sLayer(bytes: Uint8Array): boolean {
  if (head(bytes, 4) !== "PK\x03\x04") return false;
  const near = (at: number): boolean => /3dSceneLayer\.json\.gz|@specialIndexFileHASH128/.test(head(bytes, 65536, at));
  return near(0) || (bytes.length > 65536 && near(bytes.length - 65536));
}

export const i3sSpec: FormatSpec = {
  id: "i3s",
  name: "I3S",
  long: "Esri I3S scene layer package",
  extensions: ["slpk"],
  mime: "application/octet-stream",
  versions: [
    versionRow("1.6", "I3S 1.6", undefined, "store.version 1.6, per-node index documents", "part", "no", "a public integrated mesh (WGS 84) reads as triangles in a local east-north-up frame; textures are not applied"),
    versionRow("1.7", "I3S 1.7", undefined, "store.version 1.7, node pages and geometryDefinitions", "part", "no", "a public 3D object layer (1,041,800 triangles) reads from its uncompressed buffers; Draco buffers and textures are not read"),
    versionRow("1.8", "I3S 1.8", undefined, "store.version 1.8", "part", "no", "a public Web Mercator layer reads, scaled to true metres; leaves stored only as Draco are counted and left out"),
    versionRow("1.9+", "I3S 1.9 and 1.10", undefined, "store.version 1.9 or 1.10", "untested", "no", "no public file read yet"),
    versionRow("2.0", "I3S 2.0 point cloud", undefined, "layerType PointCloud, lepcc-xyz", "no", "no", "LEPCC-compressed points are not decoded: refused"),
  ],
  detect: (bytes) => zipWithI3sLayer(bytes),
};
