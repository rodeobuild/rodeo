# @rodeo.build/stage

The editor's stage and theatre lighting maths, with no DOM and no Node APIs, so it runs the same in a browser, a worker, Node, Deno or Bun. Each module is imported on its own (`@rodeo.build/stage/<module>`).

| | |
|---|---|
| `detailShapes` | a detail drawing's shapes: a break line, batt and rigid insulation, brick courses, steel and lumber sections, bolts, welds, plants and fasteners |
| `markerShapes` | a drawing's markers, text and dimensions |
| `labelLegend` | a legend's label sizes and layout |
| `stageShapes` | a stage's deck, steps and ramp |
| `stageSolids` | the 3D of a stage deck with its railings and braces, stage steps, a ramp, a television, a video screen and a blended screen |
| `stageLayout` | a stage's layout and the minimum number of legs |
| `fixture` | a lighting fixture's model: its types, its focus plane and its parameters |
| `gels` | the gel colours |
| `photometry` | a fixture's beam photometry: the lux stats and the coverage of a wash |
| `washPlan` | a wash's plan and its columns |
| `lightingDeviceShapes` | a lighting device's accessories, names and shapes |
| `lightingDeviceSolids` | a lighting device's solids |
| `lightHeight` | a light's height above the floor |

Its checks (`src/*.check.ts`, run with `npx tsx packages/stage/src/<name>.check.ts` from `web/`) import only its own files, its dependencies and `node:`. The checks that need the editor (`labelLegend.check.ts`, which imports the legend book and the lighting shapes' editor side) stay in `web/src`.

## Licence

MIT OR Apache-2.0.
