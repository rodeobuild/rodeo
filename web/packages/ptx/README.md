# @rodeo.build/ptx

Reads text point clouds: Leica Cyclone PTX (every scan's points, each through its scan's pose matrix), PTS, and XYZ (with ASCII `.asc`). Points with no return (`0 0 0` in a PTX) are left out.

One of [Rodeo](https://rodeo.build)'s format packages. It reads into a point cloud (`PointCloud` from [@rodeo.build/vwx](../vwx)). Plain ECMAScript with no DOM and no Node APIs.

## Use

```js
import { ptx } from "@rodeo.build/ptx";

if (ptx.detect(bytes)) {
  const cloud = ptx.read(bytes);
  console.log(cloud.count);
}
```

`import { ptxSpec } from "@rodeo.build/ptx/info"` gives what the format is (its extension, versions and `detect`) without loading the reader.

PTX, PTS and XYZ are read in pieces of a megabyte, so a file of gigabytes is never one string. Their units are metres.

## Versions

<!-- versions:start -->
Made from the package's specs (src/info.ts) by `npx tsx scripts/packages.ts write`.

**PTS point cloud (a count, then x y z intensity and colour)** (`pts`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| PTS text |  | yes | — | x y z, intensity and colour when the lines have them; the file's own intensity range is stretched to 16 bits; metres assumed |

**Leica Cyclone PTX point cloud** (`ptx`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Leica Cyclone PTX |  | yes | — | every scan's points, placed by its 4 x 4 matrix (metres); intensity 0 to 1 becomes 16 bits; colour when the file has it; points with no return (0 0 0) are left out |

**XYZ point cloud (one point a line)** (`xyz`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| XYZ text |  | yes | — | x y z a line, split by spaces, commas or semicolons, with an intensity, a colour (0 to 255) or both; normals and other columns are left out; metres assumed |
<!-- versions:end -->

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/ptx](https://github.com/rodeobuild/rodeo/tree/main/web/packages/ptx).
