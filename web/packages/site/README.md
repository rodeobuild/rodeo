# @rodeo.build/site

The editor's site and terrain maths, with no DOM and no Node APIs, so it runs the same in a browser, a worker, Node, Deno or Bun. Each module is imported on its own (`@rodeo.build/site/<module>`).

| | |
|---|---|
| `siteModelShapes` | the site surface: triangulation, height lookups, contour lines and the surface's cut and fill |
| `siteGrading` | the grading of pads and slopes against the ground: view fields, balanced pads, gentlest slope, hidden outlines and faces |
| `sitePathShapes` | the site's paths and their figures |
| `gradeShapes` | the grade lines, their crossings and their labels |
| `terrain` | the terrarium terrain tiles: decoding, sampling, grids, contours and their simplification |
| `clip` | clipping the site features to a rectangle |
| `ground3d` | the ground faces, trees and strips of the site's 3D model |
| `shapes`, `geo`, `model` | the site context's shared helpers, its geo constants and its model types |

Its checks (`src/*.check.ts`, run with `npx tsx packages/site/src/<name>.check.ts` from `web/`) import only its own files, its dependencies and `node:`.

## Licence

MIT OR Apache-2.0.
