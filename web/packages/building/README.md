# @rodeo.build/building

The editor's building framing maths, with no DOM and no Node APIs, so it runs the same in a browser, a worker, Node, Deno or Bun. Each module is imported on its own (`@rodeo.build/building/<module>`).

| | |
|---|---|
| `roofFaceShapes` | one sloping roof slab over a closed outline: its rings, its holes and its cuts |
| `wallFramerShapes` | a wall's framing pieces (studs, plates, headers, sills and cripples), the wall's frame information and the piece counts |

Its checks (`src/*.check.ts`, run with `npx tsx packages/building/src/<name>.check.ts` from `web/`) import only its own files, its dependencies and `node:`.

## Licence

MIT OR Apache-2.0.
