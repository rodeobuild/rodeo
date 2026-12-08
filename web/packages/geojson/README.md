# @rodeo.build/geojson

Reads GeoJSON, the JSON format of geographic features: a FeatureCollection, a Feature or a bare geometry, in RFC 7946 or the 2008 form with its crs member, and text sequences or newline-delimited records. Each feature's geometry comes in as drawing shapes in plan, its properties as the attribute table, in the same shape as a shapefile's read.

One of [Rodeo](https://rodeo.build)'s format packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun. It builds on [@rodeo.build/shapefile](../shapefile) for the geometry and attribute types it shares.

## Use

```js
import { geojson, readGeoJson } from "@rodeo.build/geojson";

if (geojson.detect(bytes)) {
  const read = geojson.read(bytes, { name: "parks.geojson" });
  console.log(read.features, read.noGeometry, read.sets.map((s) => s.name));
}
```

`import { geojsonSpec } from "@rodeo.build/geojson/info"` gives what the format is (its extension, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| GeoJSON 2008 | `"crs" member` | partly | — | named CRS84, EPSG:4326 and metre systems are used; a linked crs is not followed |
| GeoJSON (RFC 7946) |  | partly | — | every geometry type, properties and text sequences; the antimeridian is not cut |
<!-- versions:end -->

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/geojson](https://github.com/rodeobuild/rodeo/tree/main/web/packages/geojson).
