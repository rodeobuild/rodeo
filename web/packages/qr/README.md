# @rodeo.build/qr

QR codes (ISO/IEC 18004) for the editor's Hyperlink tool and focus cards, with no DOM and no Node APIs, so it runs the same in a browser, a worker, Node, Deno or Bun. Each module is imported on its own (`@rodeo.build/qr/<module>`).

| | |
|---|---|
| `qrCode` | the text in byte mode as UTF-8, at error correction level M, in the smallest version (1 to 40) that holds it, under the mask with the lowest penalty; `moduleRects` merges its dark modules into rectangles |

Its checks (`src/*.check.ts`, run with `npx tsx packages/qr/src/<name>.check.ts` from `web/`) import only its own files, its dependencies and `node:`.

## Licence

MIT OR Apache-2.0.
