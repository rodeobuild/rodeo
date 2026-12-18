# @rodeo.build/astro

Sun, moon and tide maths for the editor's studies, with no DOM and no Node APIs, so it runs the same in a browser, a worker, Node, Deno or Bun. Each module is imported on its own (`@rodeo.build/astro/<module>`).

| | |
|---|---|
| `astro` | the sun's and moon's positions, sidereal time, rising and setting (`sunPassage`, `moonPassage`), the seasons, moon phases and the day's sun (`sunDay`) |
| `tide` | the tide model: the tidal pull, the tide's height and levels, and its turns |

Its checks (`src/*.check.ts`, run with `npx tsx packages/astro/src/<name>.check.ts` from `web/`) import only its own files and `node:`.

## Licence

MIT OR Apache-2.0.
