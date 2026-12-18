# @rodeo.build/raster

Bitmap maths for an editor's raster layers, with no DOM and no Node APIs, so it runs the same in a browser, a worker, Node, Deno or Bun. Each module is imported on its own (`@rodeo.build/raster/<module>`), so a bundler leaves out what a program does not use.

| | |
|---|---|
| `Raster`, `Mask`, `Rgb` (`types`) | a picture's RGBA pixels, a selection's mask, a colour |
| `gaussianBlur`, `boxBlur`, `convolveSeparable`, `convolve3x3` (`filters/convolve`) | blur and convolution over a whole buffer |
| `distanceTo`, `expand`, `contract`, `feather`, `band`, `border`, `smooth`, `combine` (`select/ops`) | selection maths |
| `resampleRaster`, `sampleRaster` (`resample`) | resampling between sizes |
| `inpaint`, `healBlend` (`inpaint`) | filling a region from its surroundings |
| `transformRaster`, `coverRect` (`transform`) | transforms of a picture |
| `flattenLayers`, `mergeLayers`, `placeRaster` (`imageMath`) | layer maths |
| `adjust/tone`, `adjust/colour`, `adjust/color` | tone curves, levels and colour adjustments |

Its checks (`src/*.check.ts`, run with `npx tsx packages/raster/src/<name>.check.ts` from `web/`) import only its own files and `node:`.

## Licence

MIT OR Apache-2.0.
