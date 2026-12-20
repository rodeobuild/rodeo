# @rodeo.build/geom

The editor's 2D and 3D geometry, with no DOM and no Node APIs, so it runs the same in a browser, a worker, Node, Deno or Bun. Each module is imported on its own (`@rodeo.build/geom/<module>`), so a bundler leaves out what a program does not use.

| | |
|---|---|
| `sectionView`, `sectionDrawing`, `nearestHit` (`sectionCut`) | a section cut of meshes: the drawing's segments and fills, and the nearest hit |
| `offsetPolyline`, `distToPolyline`, `pointInPolygon` (`geom`) | polylines and rings: offsets, distances, containment |
| `trimRange`, `intersections`, `splitAtAll`, `meetPoint`, `moveEnd`, `distanceToPath` (`cutting`) | cutting, trimming, splitting and joining shapes' paths |

Its checks (`src/*.check.ts`, run with `npx tsx packages/geom/src/<name>.check.ts` from `web/`) import only its own files and `node:`.

## Licence

MIT OR Apache-2.0.
