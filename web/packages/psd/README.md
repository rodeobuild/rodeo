# @rodeo.build/psd

Reads and writes Photoshop files: PSD and PSB, with their layers, masks, groups, blend modes, effects, text and vector masks, guides and slices, and the merged picture. It writes layered 8-bit RGB PSD files, and a layer-at-a-time writer for the render layers.

One of [Rodeo](https://rodeo.build)'s packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { readPsd, writePsd } from "@rodeo.build/psd";

const doc = await readPsd(bytes); // PsdDoc: size, resolution, colour mode, layers as a tree, the merged picture
const out = writePsd(doc); // Uint8Array, a PSD file
```

`PsdWriter` (from `@rodeo.build/psd/layerWriter`) builds a PSD a layer at a time, packing each layer as it is added.

Photoshop is a raster file, so the package has no `FormatSpec`: its readers return a PSD document of pixels and layers, not the drawing or mesh model the other format packages give.

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/psd](https://github.com/rodeobuild/rodeo/tree/main/web/packages/psd).
