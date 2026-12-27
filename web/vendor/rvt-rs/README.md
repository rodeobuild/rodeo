# rvt-rs (vendored build)

The WebAssembly build of [rvt-rs](https://github.com/DrunkOnJava/rvt-rs), an open-source,
clean-room reader for Revit files (Apache-2.0; licence and notice in
`public/licences/rvt-rs.txt`, linked from Help > About). `packages/rvt/src/rvtModel.ts` reads a Revit
model's levels, elements, geometry and parameters with it, in the import's worker
(`src/app/revitImport.worker.ts`) in the browser and directly under Node in the checks.

- Version: main at `eb968d76b9783f2d5960b40751aa65dfee9ca034` (2026-12-25, 74 commits after v0.31.0),
  `rvt-wasm` crate, release profile, no wasm-opt. Before it, v0.27.0 (72b8b6d8).
- Patched with `scripts/rvt-wasm.patch`, for what upstream doesn't do.
- Built with rustc 1.97.1 and wasm-bindgen 0.2.118 (`--target web --out-name rvt`).
- `rvt_bg.wasm` sha256 `0b88f9ca33ab2037ee17cce3051b7fcd3be622673fd6a63a9cd819fda7774434` (16.8 MB, 5.3 MB gzipped; v0.27.0's was 12.2 and 4.1).

## What upstream has taken over

- By v0.27.0: saved graphics on Revit 2015 to 2022, external symbols with no `m_GRepId`, flip controls
  (GBiFlipControl), curved edges whose fixed parameter drifts, cylinders with two loops, trims that are not the
  rectangle of their parameters, ellipse and Hermite curves, and `SavedMeshChoice::All`.
- By eb968d76, and so dropped from the patch: a beam drawn from its saved mesh where its section is not the plain
  rectangle of its box; a railing drawn from its mesh when the mesh doesn't fill its box (the gate is gone, so the
  37 railings of the public railing sample are drawn, all boxes before); the native releases Rodeo named itself; the
  memo of each partition's runs of `0xff` and of its ids; the plan memo in `native_parameters.rs`; and the
  changes to `partition_level_records.rs`.
- Saved meshes are upstream's default now, for every element (`savedMeshes`), on Revit 2015 to 2027.

## What the patch does

- The binding: `savedMeshes` also takes `"doors"` (doors and windows alone, for a model too large for the rest) and
  `"all"`; `familyExtrusions: true` is `rvt-ifc --family-extrusions`; `savedProvenance: false` (the editor's open)
  leaves out each saved element's `source` JSON and its record's digest, which the open never reads;
  `savedClassIds(bytes, maxId, classes, limits)` gives the ids from 0 to maxId whose records are of the named classes and hold a
  saved parameter, decoding only those classes' records (the grids and levels census).
- `keep_undrawn_boxes`: a railing, toposolid or plant whose saved graphics can't be read, or hold lines alone (a tree
  of Revit's own library is a crown of model lines), keeps the box of its record, where upstream leaves the element out. Rodeo draws a
  plant's box as a tree.
- A sloped beam whose rectangle its mesh doesn't fill is drawn from the mesh, however its ends are cut. Upstream leaves
  one cut across a curved face alone, as Revit releases save that cut with other vertices.
- A set of rebar is one element on every release (upstream: from 2025).
- Admission: an element with up to four faces (at most a tenth) that did not decode is drawn from the rest where they
  fill its box on every axis with no triangle spanning it, railings excepted.
- A retry for each element still boxed because its saved graphics didn't decode whole: ruled
  faces between arc, ellipse, Hermite profiles and a point end (read as the apex), refused
  where their edges disagree with their neighbours by more than 0.003 ft; Hermite surfaces
  meshed inside their trim loops from the shared edge samples; any face upstream's grid
  refuses meshed inside its trim loops instead (a constrained Delaunay triangulation refined
  inside the boundary, islands beside the outline, constraints recovered by cavity
  retriangulation), with a boundary chord too coarse for the tolerance split at one point on
  the shared edge in both faces (a flat neighbour's outline taking the same point); trim loops
  joined within 1e-3 ft; a curved edge up to 1e-4 ft off the plane beside it; and a turned
  element's lines read in its own frame, where they may complete any axis of its box (one short
  axis may stay open for parts Revit hides, and a strip lying along one axis, such as a
  moulding, doesn't count as spanning the box). The retry is kept only where the element then
  passes every check: a body with a face drawn by these rules must fill its record box, and its
  open edges (T-junctions and seams within 0.05 ft aside) must lie on one rim. There a triangle
  whose corners the 0.003 ft merge joins is read both ways, as closing the edge it folds onto
  and as not there (a sliver fanned to a fillet arc finer than that folds flat), and the body is
  kept where either reading leaves one rim.
- A curved shell the retry still refuses for open edges is decoded a third time with its ruled
  faces gridded in bands along their twist, rows never closer than the display tolerance, and
  only each face's boundary vertices joined in the rim test.
- A railing's top rail and handrails, which Revit keeps as a profile and a path with no faces,
  are swept from their own records: the profile family's loop (lines, arcs or ellipses) along
  the path, which already holds the rail's extensions and offset; mitred where it bends, or
  rounded to the type's fillet radius where its type joins rails with fillets; capped at its
  ends; along an upright return or floor extension, only a profile centred on the path. Only
  rails placed exactly are swept, with profiles symmetric about their y axis and no joins set
  rail by rail. A railing gets its rails where all of them sweep and the whole stays in its box.
- A project's table of element ids (`Global/ElemTable`) with a few rows out of order, a repeated id or
  fewer rows than it states is read (`elem_table.rs`, `native_index.rs`), where upstream then gives no
  element at all, and no units or phases for a repeated id. For a table of neither known row size, on Revit
  2024 and later, the ids come from the element records themselves. `cargo test --lib elem_table::` in
  the patched source runs its two tests. Files with an ordinary table read as before.
- Speed, the same drawing for it: WebAssembly SIMD (`+simd128`, from the patch's `.cargo/config.toml`; every current browser has
  it, Safari from 16.4), flate2 on its zlib-rs backend, and the search for each room's parameter block trying only the
  offsets whose bytes can hold an id, 16 at a time.

`vendor/rvt-rs-detail`, the slow last pass the import's worker runs once the drawing is open and an element in it is
still a box, is still v0.15.0 (its own README).

Rebuild with `scripts/rvt-wasm.sh [tag or commit]`. These files are generated: don't edit them.
