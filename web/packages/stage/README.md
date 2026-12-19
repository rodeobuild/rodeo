# @rodeo.build/stage

The editor's stage and theatre lighting maths, with no DOM and no Node APIs, so it runs the same in a browser, a worker, Node, Deno or Bun. Each module is imported on its own (`@rodeo.build/stage/<module>`).

| | |
|---|---|
| `detailShapes` | a detail drawing's shapes: the placed parts and their outlines |
| `stageShapes` | a stage's deck, steps and ramp |
| `stageLayout` | a stage's layout and the minimum number of legs |

Its checks (`src/*.check.ts`, run with `npx tsx packages/stage/src/<name>.check.ts` from `web/`) import only its own files, its dependencies and `node:`.

## Licence

MIT OR Apache-2.0.
