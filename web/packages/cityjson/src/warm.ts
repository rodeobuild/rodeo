// cityjson.wasm's warm-up (format's WasmSlot.warmWith, see "First calls" in format/src/wasm.ts): a made-up CityJSON 2.0
// file read by operation 3 as parseCityJson reads one. Its answer is dropped; what matters is that the reader's usual code
// runs once (a transform and a projected CRS, a building with semantics and attributes, a solid with a hole in a face,
// a material, a lower LoD left out), so a program that warms the module finds it compiled. Made up here, from no file.

const box = (b: number): number[][][] => [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].map((f) => [f.map((k) => b + k)]);

const vertices: number[][] = [];
for (const [x, y] of [[0, 0], [20000, 0]]) for (const [dx, dy, dz] of [[0, 0, 0], [10000, 0, 0], [10000, 8000, 0], [0, 8000, 0], [0, 0, 6000], [10000, 0, 6000], [10000, 8000, 6000], [0, 8000, 6000]]) vertices.push([x + dx!, y + dy!, dz!]);
// a hole in the second box's roof
vertices.push([22000, 2000, 6000], [22000, 4000, 6000], [24000, 4000, 6000], [24000, 2000, 6000]);
const second = box(8);
second[1] = [[12, 13, 14, 15], [16, 17, 18, 19]];

/** The made-up file. */
export const WARM_CITYJSON: string = JSON.stringify({
  type: "CityJSON",
  version: "2.0",
  transform: { scale: [0.001, 0.001, 0.001], translate: [500000, 5400000, 0] },
  metadata: { referenceSystem: "https://www.opengis.net/def/crs/EPSG/0/25832" },
  appearance: { materials: [{ name: "brick", diffuseColor: [0.6, 0.3, 0.2] }] },
  CityObjects: {
    B1: {
      type: "Building",
      attributes: { name: "One", measuredHeight: 6, roofType: "flat", storeys: [1, 2], owner: { kind: "city", public: true } },
      geometry: [
        { type: "MultiSurface", lod: 1, boundaries: box(0) },
        {
          type: "Solid",
          lod: "2",
          boundaries: [box(0)],
          semantics: { surfaces: [{ type: "GroundSurface" }, { type: "RoofSurface" }, { type: "WallSurface" }], values: [[0, 1, 2, 2, 2, null]] },
          material: { brick: { values: [[0, 0, 0, 0, null, null]] } },
        },
      ],
    },
    B2: { type: "BuildingPart", parents: ["B1"], geometry: [{ type: "MultiSurface", lod: 2, boundaries: second }] },
  },
  vertices,
});
