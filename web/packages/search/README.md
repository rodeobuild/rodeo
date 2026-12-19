# @rodeo.build/search

The editor's Search Everything maths, with no DOM and no Node APIs, so it runs the same in a browser, a worker, Node, Deno or Bun. Each module is imported on its own (`@rodeo.build/search/<module>`).

| | |
|---|---|
| `fuzzy` | matches a query against a text by six tiers (exact, last menu part, word run, words, initials, inside a word, scattered) and scores the match |
| `describe` | the names and labels that describe an object: its kind, its layer, its symbol and its text |

Its checks (`src/*.check.ts`, run with `npx tsx packages/search/src/<name>.check.ts` from `web/`) import only its own files, its dependencies and `node:`. The checks that need the editor stay in `web/src`.

## Licence

MIT OR Apache-2.0.
