# @rodeo.build/kml

Reads and writes KML and KMZ, Google Earth's placemark format (a KMZ is a zip holding its doc.kml). Reading takes placemarks, folders and styles as drawing shapes, with their names and colours, and gx: tracks; a KMZ is read as its doc.kml. Writing takes a drawing's meshes with their layer and object names and the places they are at, and writes KML 2.2 placemarks in folders by layer.

One of [Rodeo](https://rodeo.build)'s format packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun. It builds on [@rodeo.build/shapefile](../shapefile) for the geometry it shares with the GIS readers.

## Use

```js
import { kml, readKml } from "@rodeo.build/kml";

const read = kml.read(bytes, { name: "sites.kml" }); // or a KMZ's bytes
const text = kml.write(meshes, { name: "Site", layerName, objectName, place, zOffset: 0 });
```

`import { kmlSpec } from "@rodeo.build/kml/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| KML 2.2 | `kml/2.2` | partly | partly | placemarks, folders and styles' colours; ground overlays and network links are not read |
| KML 2.3 | `kml/2.3` | partly | — | Google's gx: tracks read; no 2.3 file tried |
<!-- versions:end -->

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/kml](https://github.com/rodeobuild/rodeo/tree/main/web/packages/kml).
