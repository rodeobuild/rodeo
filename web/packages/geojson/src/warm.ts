// geojson.wasm's warm-up (format's WasmSlot.warmWith, see "First calls" in format/src/wasm.ts): a made-up
// FeatureCollection with a feature of each geometry type, a polygon with a hole wound the wrong way, a ring left open,
// properties of every kind (whole and decimal numbers, booleans, text, null, a nested object) and a named crs, read by
// operation 2 as readGeoJson reads a file. Its answer is dropped; what matters is that the reader's usual code runs once,
// so a program that warms the module (the editor, while its import picker is open) finds it compiled. Made up here, from
// no file.

const square = (x: number, y: number, s: number): number[][] => [
  [x, y],
  [x + s, y],
  [x + s, y + s],
  [x, y + s],
  [x, y],
];

/** The made-up file. */
export const WARM_GEOJSON: string = JSON.stringify({
  type: "FeatureCollection",
  crs: { type: "name", properties: { name: "urn:ogc:def:crs:OGC:1.3:CRS84" } },
  features: [
    { type: "Feature", id: 1, properties: { name: "Well", depth: 12.5, open: true, note: null }, geometry: { type: "Point", coordinates: [-0.1275, 51.5072] } },
    { type: "Feature", id: 2, properties: { name: "Stones", depth: 3, open: false, tags: { kind: "ruin" } }, geometry: { type: "MultiPoint", coordinates: [[-0.12, 51.5], [-0.11, 51.51, 20]] } },
    { type: "Feature", properties: { name: "Lane", lanes: 2 }, geometry: { type: "LineString", coordinates: [[-0.13, 51.5], [-0.12, 51.51], [-0.11, 51.5]] } },
    { type: "Feature", properties: { name: "Paths", lanes: 1.5 }, geometry: { type: "MultiLineString", coordinates: [[[-0.1, 51.5], [-0.1, 51.52]], [[-0.09, 51.5], [-0.08, 51.5]]] } },
    { type: "Feature", properties: { name: "Yard", area: 1e-6 }, geometry: { type: "Polygon", coordinates: [square(-0.12, 51.5, 0.01), square(-0.118, 51.502, 0.002).reverse()] } },
    { type: "Feature", properties: { name: "Plots" }, geometry: { type: "MultiPolygon", coordinates: [[square(-0.1, 51.5, 0.01)], [square(-0.08, 51.5, 0.01).slice(0, 4)]] } },
    { type: "Feature", properties: { name: "Site" }, geometry: { type: "GeometryCollection", geometries: [{ type: "Point", coordinates: [-0.05, 51.5] }, { type: "LineString", coordinates: [[-0.05, 51.5], [-0.04, 51.51]] }] } },
    { type: "Feature", properties: { name: "Nothing" }, geometry: null },
  ],
});
