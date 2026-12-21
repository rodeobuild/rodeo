# @rodeo.build/las

Reads LAS point clouds (the ASPRS format, versions 1.0 to 1.4), LAZ (LASzip compressed points, decoded with laz-perf) and COPC (a LAZ file with an octree index): positions, colour, intensity and classification of every point, with the header's fields, the coordinate system and the classes kept.

One of [Rodeo](https://rodeo.build)'s format packages. It reads into a point cloud (`PointCloud` from [@rodeo.build/vwx](../vwx), the drawing model's modules). Plain ECMAScript with no DOM and no Node APIs. A LAZ file is decoded with laz-perf, whose WebAssembly a browser program passes in as `wasm` (its URL); under Node laz-perf finds its own.

## Use

```js
import { las, readLasFile } from "@rodeo.build/las";

if (las.detect(bytes)) {
  const cloud = await readLasFile(bytes, wasm); // wasm: laz-perf's URL in a browser, omitted under Node; or las.read(bytes, { wasm })
  console.log(cloud.count, cloud.header);
}
```

`import { lasSpec } from "@rodeo.build/las/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| LAS 1.0 | `LASF 1.0` | yes | — | every public file matches laspy |
| LAS 1.1 | `LASF 1.1` | yes | — | every public file matches laspy |
| LAS 1.2 | `LASF 1.2` | yes | yes | colour formats 2 and 3 too; every public file matches laspy; written as format 2 (colour) or 0 |
| LAS 1.3 | `LASF 1.3` | yes | — | waveform packets are not read; checked on laspy-made files |
| LAS 1.4 | `LASF 1.4` | yes | — | formats 6 to 10 and extra bytes |
| LAZ (LASzip) and COPC | `point format with bit 7 set, a LASzip record` | partly | — | point formats 0 to 3 and 6 to 8, chunked and COPC, decoded with laz-perf and checked point for point against laspy on 16 of 18 public files; waveform formats and LASzip 1.x refused |
<!-- versions:end -->

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Its dependency laz-perf is Apache-2.0. The code is in [web/packages/las](https://github.com/rodeobuild/rodeo/tree/main/web/packages/las).
