# @rodeo.build/e57

Reads ASTM E57 point clouds, the 3D imaging data format of the ASTM committee E57: the points, colour and intensity of every scan, each placed by its pose.

One of [Rodeo](https://rodeo.build)'s format packages. It reads into a point cloud (`PointCloud` from [@rodeo.build/vwx](../vwx)). Plain ECMAScript with no DOM and no Node APIs.

## Use

```js
import { e57 } from "@rodeo.build/e57";

if (e57.detect(bytes)) {
  const cloud = e57.read(bytes);
  console.log(cloud.count);
}
```

`import { e57Spec } from "@rodeo.build/e57/info"` gives what the format is (its extension, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| E57 1.0 |  | yes | — | points, colour and intensity of every scan, placed by its pose; 31 public files match pye57, pictures are not read; the plan keeps at most 100,000 points |
<!-- versions:end -->

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/e57](https://github.com/rodeobuild/rodeo/tree/main/web/packages/e57).
