// What OGC 3D Tiles is (the Open Geospatial Consortium's tile format for streaming 3D models and point clouds, under a
// tileset.json), without its reader: the tile extensions, its versions with how far this package reads each, and how its
// tile files are told apart. Rodeo's format table and version ledger (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const tiles3dSpec: FormatSpec = {
  id: "3dtiles",
  name: "3D Tiles",
  long: "3D Tiles tile",
  extensions: ["b3dm", "i3dm", "pnts", "cmpt"],
  mime: "application/octet-stream",
  versions: [
    versionRow("1.0", "3D Tiles 1.0", 2019, "b3dm, i3dm, pnts and cmpt tiles (version 1) under a tileset.json with asset.version 1.0", "part", "no", "Cesium's public sample tilesets: batched models, instanced models (one copy per instance), point clouds and composites, placed by each tile's transform and turned from earth-centred to east-north-up; Draco-compressed glTF is decoded; batch tables and point colours are not read"),
    versionRow("1.1", "3D Tiles 1.1", 2022, "glTF (.glb) content under a tileset.json with asset.version 1.1", "part", "no", "Cesium's public 1.1 samples: glTF content and multiple contents read; implicit tiling and metadata are not"),
  ],
  // a tile starts with its four-letter magic: b3dm, i3dm, pnts or cmpt
  detect: (bytes) => ["b3dm", "i3dm", "pnts", "cmpt"].includes(head(bytes, 4)),
};
