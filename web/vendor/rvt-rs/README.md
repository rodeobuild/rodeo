# rvt-rs (vendored build)

The WebAssembly build of [rvt-rs](https://github.com/DrunkOnJava/rvt-rs), an open-source,
clean-room reader for Revit files (Apache-2.0; licence and notice in
`public/licences/rvt-rs.txt`, linked from Help > About). `packages/rvt/src/rvtModel.ts` reads a Revit
model's levels, elements, geometry and parameters with it, in the import's worker
(`src/app/revitImport.worker.ts`) in the browser and directly under Node in the checks.

- Version: v0.27.0 (commit 72b8b6d8), `rvt-wasm` crate, release profile, no wasm-opt.
- Inflate: flate2 on its zlib-rs backend (pure Rust, `default-features = false`) instead of miniz_oxide. The
  patch's Cargo.toml hunk makes that change; it is about 4 to 5% off the read on a 57 MB file, and the 695-file hash
  pass (JSON, glTF, IFC) matches the miniz build.
- Upstream now does what Rodeo's patch did on v0.15.0 for: saved graphics on Revit 2015 to 2022,
  external symbols with no `m_GRepId`, flip controls (GBiFlipControl), curved edges whose fixed
  parameter drifts, cylinders with two loops, trims that are not the rectangle of their
  parameters, ellipse and Hermite curves, and `SavedMeshChoice::All`.
- Patched with `scripts/rvt-wasm.patch`, for what upstream doesn't do:
  - The binding: `savedMeshes` also takes `"all"` (every element rvt-rs has only as its record's
    box drawn from the mesh Revit saved for display, as `rvt-ifc --saved-meshes`), and
    `familyExtrusions: true` is `rvt-ifc --family-extrusions`. Saved meshes are read on Revit 2015
    to 2022 files too (upstream's default for them is 2023 to 2027).
  - Under `"all"`, a beam whose section is the plain rectangle of its record box is drawn from its
    saved mesh, Revit's own section (a bar joist's web, say), where upstream draws the rectangle
    along its line; one whose mesh decodes only in part is tried again on the retry below and
    stays on its line if that fails.
  - Admission: a railing's saved mesh is taken only where it fills its box; an element with up
    to four faces (at most a tenth) that did not decode is drawn from the rest where they fill
    its box on every axis with no triangle spanning it, railings excepted.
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
    rail by rail. A railing drawn from its saved mesh gets its rails where all of them sweep and
    the whole stays in its box. A railing whose mesh doesn't fill its box is tried once more with
    them, and kept where the whole fills its box or ends at the top its records give it (the top
    of its path plus its type's highest rail).
  - A project's table of element ids (`Global/ElemTable`) with a few rows out of order, a repeated id or
    fewer rows than it states is read (`elem_table.rs`, `native_index.rs`), where upstream then gives no
    element at all, and no units or phases for a repeated id. For a table of neither known row size, on Revit
    2024 and later, the ids come from the element records themselves. `cargo test --lib elem_table::` in
    the patched source runs its two tests. Files with an ordinary table read as before.
- Built with rustc 1.97.1 and wasm-bindgen 0.2.118 (`--target web --out-name rvt`).
- WebAssembly SIMD (`+simd128`, from the patch's `.cargo/config.toml`): memchr's substring search, which every
  research pass runs, takes its packed-pair path instead of the scalar fallback. The open of a 57 MB Revit 2026
  file (Node, fresh process, three runs each) went from 4.7 to 5.1 s to 4.1 to 4.6 s, with the same JSON and glTF bytes.
  Needs WebAssembly SIMD: every current browser has it (Safari from 16.4).
- `rvt_bg.wasm` sha256 `49b91358dbee2bb34ce98b9934a7ff20e3367416dc388234ead7f6a3aaf559dd`. Adds the binding `savedClassIds(bytes, maxId, classes, limits)` (rvt-wasm patch): the ids from 0 to maxId whose records are of the named classes and hold a saved parameter, read by `native_element_parameters::read_classes`, which decodes only those classes' records and serializes no values (Rodeo's grids and levels census, 0.6 s against 2.9 s for `savedParameters` on the 34 MB 2024 sample; the same ids on the 58 readable public samples). `savedParameters` is unchanged. The 0xff-run memo (`RevitFile::ff_run_starts`): each partition's runs of `0xff` are found once per open, not once per Level scan. The same JSON and glTF bytes as the previous build on omar and on the public samples rst 2014, 2016, 2017, 2018, 2022, 2024 and 2026, rme 2025, magnetar 2023 and rac 2023.
- Rooms and railings (2026-12-22): the search for each room's parameter block tries only the offsets whose bytes can hold an id,
  found 16 bytes at a time with WebAssembly SIMD, and the railings pass inflates only the groups its records are in, from an
  index made while the partitions' copies are still held. 57 MB Revit file 7.1 to 6.7 s in all, 34 MB 5.5 to 5.3; the same
  drawing, byte for byte, from 59 public files.
- `savedProvenance: false` (the editor's open path) leaves out each saved element's `source` JSON and its record's
  body digest, which the open never reads (about 70 ms of body_sha256 per open on omar). Default true.
- `vendor/rvt-rs-detail`, the slow last pass the import's worker runs once the drawing is open,
  is still v0.15.0 (its own README).

Rebuild with `scripts/rvt-wasm.sh [tag]`. These files are generated: don't edit them.
