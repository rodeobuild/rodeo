# @rodeo.build/machine

The editor's machine-design shapes as plain geometry, with no DOM and no Node APIs, so they run the same in a browser, a worker, Node, Deno or Bun. Each module is imported on its own (`@rodeo.build/machine/<module>`).

| | |
|---|---|
| `machineShapes` | a drilled hole, a tapped hole, a slot, a pattern of holes, an external thread, and a shaft or bore with its keyway |

Its checks (`src/*.check.ts`, run with `npx tsx packages/machine/src/<name>.check.ts` from `web/`) import only its own files, its dependencies and `node:`.

## Licence

MIT OR Apache-2.0.
