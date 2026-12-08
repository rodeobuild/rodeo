# @rodeo.build/shapefile

Reads and writes ESRI Shapefiles: the .shp geometry with its .shx index, the .dbf attribute table (with its .dbt or .fpt memos), the .cpg code page and the .prj coordinate system, from the files picked or a zip of them. Points, multipoints, polylines, polygons and MultiPatch shapes are read in plan (Z heights kept, MultiPatch as triangles). Writing takes one kind of shape and its fields, and zips the .shp, .shx, .dbf, .cpg and, for a UTM or Pseudo-Mercator system, .prj.

One of [Rodeo](https://rodeo.build)'s format packages. The reader and writer are plain ECMAScript with no DOM and no Node APIs, so they run in a browser, a worker, Node, Deno or Bun. It depends on [@rodeo.build/worksheet](../worksheet) for the text decoding it shares with the table readers, and its geometry helpers (`geo`) serve [GeoJSON](../geojson) and [KML](../kml).

## Use

```js
import { shp, readShapefiles } from "@rodeo.build/shapefile";

const sets = readShapefiles(new Map([["roads.shp", shpBytes], ["roads.dbf", dbfBytes]]));
const zip = shp.write(sets[0]); // the set zipped, named by its name
```

`import { shapefileSpec } from "@rodeo.build/shapefile/info"` gives what the format is (its extension, its version and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Shapefile |  | yes | partly | the format has one version; Z, M and MultiPatch shapes are read (MultiPatch as meshes, Z shapes flat), and an export georeferenced in UTM or Pseudo-Mercator writes its .prj |
<!-- versions:end -->

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/shapefile](https://github.com/rodeobuild/rodeo/tree/main/web/packages/shapefile).
