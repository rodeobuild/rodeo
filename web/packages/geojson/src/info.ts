// What GeoJSON is (the JSON format of geographic features, RFC 7946 and the 2008 draft before it), without its reader:
// its extension, its versions with how far this package reads each, and how its files are told apart. Rodeo's version
// ledger (web/src/convert/versions.ts) takes it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const geojsonSpec: FormatSpec = {
  id: "geojson",
  name: "GeoJSON",
  long: "GeoJSON",
  extensions: ["geojson"],
  mime: "application/geo+json",
  versions: [
    versionRow("2008", "GeoJSON 2008", 2008, '"crs" member', "part", "no", "named CRS84, EPSG:4326 and metre systems are used; a linked crs is not followed"),
    versionRow("rfc7946", "GeoJSON (RFC 7946)", 2016, undefined, "part", "no", "every geometry type, properties and text sequences; the antimeridian is not cut"),
  ],
  // a JSON object (after an optional byte order mark) whose "type" is a GeoJSON object type
  detect: (bytes) => {
    const text = head(bytes, 8192).replace(/^\xEF\xBB\xBF/, "").trimStart();
    return text.startsWith("{") && /"type"\s*:\s*"(?:Feature|FeatureCollection|GeometryCollection|Point|MultiPoint|LineString|MultiLineString|Polygon|MultiPolygon)"/.test(text);
  },
};
