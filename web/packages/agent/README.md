# @rodeo.build/agent

The editor's agent tool maths, with no DOM and no Node APIs, so it runs the same in a browser, a worker, Node, Deno or Bun. Each module is imported on its own (`@rodeo.build/agent/<module>`).

| | |
|---|---|
| `plan` | `readPlan` and `wallPaths`: a plan drawing read into walls, openings and rooms |
| `iso` | `unprojectIso`, `findAxes` and `readDrawn`: an isometric drawing read back into 3D segments |
| `check3d` | `checkSolids` and `closureOf`: whether the solids drawn close |
| `place` | `placeParts`: the built parts placed as editor shapes |
| `build` | `buildParts` and `BUILD_REFERENCE`: a part spec built into parts |

Its checks (`src/*.check.ts`, run with `npx tsx packages/agent/src/<name>.check.ts` from `web/`) import only its own files, its dependencies and `node:`.

## Licence

MIT OR Apache-2.0.
