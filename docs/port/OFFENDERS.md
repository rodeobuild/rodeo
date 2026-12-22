# Weak points: the main offenders

The ledger's Weak points are the ported functions that run slower in Rust than they did in TypeScript (or haven't been measured level yet). This page sorts them by cause, so one fix can close a whole family. The index in [README.md](README.md) counts what is left in each section.

## Resolved means

A bullet is resolved, and leaves its section's Weak points, when one of these holds:

- The routed call is level (within 10%) with the TypeScript, or faster, measured again on the bullet's own input.
- The gap is within the bridge floor: at most 50 ns a call more than the TypeScript, for a call made at most once per pointer move, dialog or command (not thousands per frame).

The new numbers then go on the line the bullet belongs to.

## The count on 2026-12-21: 134 bullets

| Cause | Bullets | What it costs | The fix |
|---|--:|---|---|
| A tiny call pays the general crossing | 39 | about 190 ns per call (encode, copy, Rust Value decode, encode the answer, JS decode) around a sum of 5 to 50 ns | **the fast lane** (below): about 30 ns per call |
| Objects handed back | 21 | the answer comes back as Values, then is rebuilt into JS objects (faces, frames, points) | flat number answers, with the caller reading them or building only what it needs |
| A big array crosses for little work | 33 | a copy of 1,000 to 1,000,000 numbers in or out around a loop of a few operations each | write the input straight into the module (`wasm.room`), keep data resident between calls, batch, or answer a count or view instead of a copy |
| Already faster or level | 25 | nothing | move the numbers to their lines and delete the bullet |
| Other | 16 | algorithm, engine or TypeScript-side costs (see below) | one at a time |

### The fast lane (format, 2026-12-21): the quick win in existing code

One change in the bridge (format's `rust/src/wasm.rs` and `src/wasm.ts`) fixes the biggest family. Numbers cross through one f64 buffer kept in the module: no message, no Value, and no allocation once the buffer is big enough.

On geom's fitDistance, the general call takes 197 ns, the fast lane 31 to 36 ns, and the TypeScript 11 to 13 ns (`web/packages/geom/src/fastLaneWasm.check.ts`).

A crate takes it with a `fast` function in its lib.rs, using the same op numbers and the same Rust maths as its `call`. [RUST.md](../../web/packages/RUST.md) ("The fast lane") has the recipe. Every tiny-call bullet can move to it, which brings each to within the bridge floor.

### What a crossing costs (measured 2026-12-21, sh3d.wasm, warm, no load)

| Input to the general call | Per call |
|---|--:|
| A number | 156 ns |
| An empty mesh tree (3 small objects) | 660 ns |
| The same with five 6-key groups | 2,056 ns (about 280 ns an object, 45 ns a key) |
| The fast lane, 1 to 12 numbers | 21 to 41 ns |

The encoder already caches each shape's keys and compiles a writer per shape, and the Rust reader shares key text (`Key::Shared`). The object cost is that of building objects at all, so the fix is not in the bridge: answer and take flat numbers (the teams' "objects out" fix). Where the work is only reading lengths (sh3d's treeFaces and treeLines count a tree's parts), no crossing can beat the TypeScript walk.

**Measuring tiny calls.** The checks wrap the fast calls in counters, and the machine ran loaded (load average up to 470). Both inflate per-call numbers. With a bare harness, solveConductor is 36 ns routed against 1 to 4 ns TypeScript (inside the floor), where its check read 101 against 13. The brief now asks for bare-harness numbers before a tiny-call bullet is judged.

### Math.min and Math.max in Rust (measured 2026-12-21)

Every crate's `js::min` and `js::max` (format js.rs) tested NaN on both sides before comparing: four comparisons for two
unequal values. They now compare first and test NaN only for values that are neither less nor greater (the same answer for
every input: 1,331 cases of 0, -0, NaN, the infinities and subnormals against Math, all equal). stage's poolExtentOf over
768 points: 2.58 to 2.08 µs. Selects in place of the branches (`core::hint::select_unpredictable`) were slower, 3.8 and 4.7 µs.

V8 still does it in 0.56 µs: on arm64 Math.min compiles to one `fmin`, which already has JavaScript's semantics (NaN in,
NaN out; -0 below 0). WebAssembly's `f64.min` is that instruction too, but stable Rust reaches it only through SIMD
(`core::arch::wasm32::f64x2_min`, simd128): `f64::minimum` is unstable. **A decision for later, not taken:** turning on
simd128 for a crate makes its module fail to load on an engine without WebAssembly SIMD (Safari before 16.4), so there the
TypeScript would run. With it, min/max-heavy loops (bounds, extents, clamps) could run at the TypeScript's speed or better.

### Big pictures (measured 2026-12-21, raster mode, 2,048²)

A picture crossing costs about 11.7 ms in and out (a threshold, a trivial loop, takes that long in the module against
47 ms in TypeScript). The answer's own copy is now gone (`DecodeOptions.into`, the crate taking the destination's bytes
over): diffusion 1.15 to 1.11×, halftone level. What is left is the source and destination going in; the way down is a
picture held in the module between passes (as paint strokes now hold their start picture).

### Which engine to measure in (2026-12-21)

The checks run in Node 22, whose V8 is older than the editor's. A module's call to an engine maths import costs very
differently in the two (a bare module calling the imported function in a loop, warm, ns a call):

| Import | Node 22 | Chromium 156 |
|---|--:|--:|
| sin, cos, exp, log, atan2 | 5 to 10 | 12 to 22 |
| sinh, cosh, tanh, expm1, log1p, log2, log10, cbrt | 25 to 38 | 13 to 19 |
| hypot (2 and 3 numbers) | 48 and 55 | 14 and 20 |
| pow | 110 | 22 |

In Node, Math.pow costs 41 ns in a JavaScript loop and 110 ns imported (an arrow round it, 75 to 86). In Chromium every
import costs about the same, and an arrow round it is no faster. So a weak point whose time is in js:: maths, measured in
Node, can be level or faster in the editor: the physical sky is 41 against 32 ms in Node and 10.8 against 17 ms in
Chromium (render.md, Resolved). The fast lane costs the same in both (Chromium: 33 ns for four numbers, 38 from an array).
**Judge a maths-heavy weak point in Chromium** with `web/scripts/wasm-browser-bench` (Playwright's headless Chromium:
bundle an entry with esbuild, run it, read the lines). WebKit, the other engine the editor meets, is not measured yet.

### Sums of what JavaScript already holds (2026-12-21)

A count or a length read over objects that live in JavaScript (treeFaces and treeLines: one `starts.length` a part, one
`lines.length` a node) costs a few reads in TypeScript, and the module needs the whole graph crossed first, every part's
corners with it: 500 trees, 0.73 ms TypeScript against 9.85 ms routed. No bridge change can make copying a model cheaper
than reading its lengths where they are. The routed counts are now the TypeScript's, and the Rust ops stay, checked to the
bit (import.md, Resolved). Port the work that makes the data (a reader, a mesher), and let it hand its counts back with
it; never cross data only to add up its lengths.

### The fast lane's own cost (measured 2026-12-21)

geom.wasm, the echo op, four numbers in and read back, warm: the raw export alone 5 ns, the raw export with the four
writes and one read 19 to 22 ns, the slot's `fastInto` or `fastNumber` 32 to 40 ns (an array input about 6 ns more than a
Float64Array). Reading the two entry points off the exports object once, not per call, saved nothing measurable (the same
run, old and new bridge alternated), so it was not kept. What is left is the call's own checks and copies, about 15 ns.
For calls just over the 50 ns floor (cables, slope dimension, freeAt), the lever is fewer crossings: one fast op for
everything a pointer move asks (cables' pathLength and nearestAlong together), not a cheaper crossing.

### What the last 21 have in common (2026-12-21, evening)

Four causes cover 19 of the 21 open bullets. Each lever is named on its bullet.

- **The caller makes numbers the TypeScript never makes** (labelPoint, align by increment, distributeAxis, door and window
  params, overlapsOf, poolExtentOf, posesAt, freeStart, guest bulges). The TypeScript body reads the editor's own objects;
  the module needs them as numbers, and that fill is now the whole gap (the Rust loops are already faster). It can't be held
  in the module, because each caller builds its objects fresh per call (`sp.ring.map(frame.toLocal)`, the audit's ranges,
  the show read per draw). The lever is in the editor: keep the numbers where the objects are made (a kept Float64Array
  next to the ring, the pose table, the outline), so nothing is filled per call. That is a caller change, one function at
  a time.
- **Building and replaying an answer** (agent steps, slab, water, grid lines 551). Window, door and hedge went under the
  TypeScript with a flat lane and a shared string list (`flatVocab.check.ts` keeps the two lists equal). The rest pay the
  replay of the answer's events into the TypeScript's objects.
- **A cold call packs the whole drawing** (PDF export cold, layers page cold, the first export's warm-up). The cold call
  copies every record and builds a Doc over all of them. The lever is a Doc over what the export reads.
- **First-call compile** (worksheet decode, about 0.9 of its 1.4 ms is V8 compiling the module on its first call): engine
  cost, not code. Warming the module earlier, which the editor owns, is the only lever.

The other two (image effects, paint modes on a whole drag) are big-picture copies, where the lever is holding the picture
in the module for the whole stroke.

The Rust itself is no longer the offender in any of the 21: where a bullet split its time, the Rust loop is level with the
TypeScript or faster.

### Where the weak-points pass stopped (2026-12-21, evening)

134 weak points at the start of the pass, 4 left. Each has its measured cause on its bullet:

- **Image effects, colour set** (commands.md): 1.10 to 1.13× in Chromium; the three 64 MB copies, one of them the answer's
  encode inside the module. Lever: a lone byte-array answer that leaves without the encode's copy (format's answer path).
- **Paint modes** (raster.md): moves 27 to 37% over in Chromium from `js::hypot2` crossing per band pixel; the one-call
  drag is copy-bound. Levers: a batched hypot import (format js, one crossing per band, Math.hypot itself so the bits
  match) and the room for the window copies.
- **Align by increment** (commands.md): 0.2 to 0.4 µs once per command, with the input already in the lane's buffer.
- **Door and window params** (tools2d.md): about 90 and 110 ns a call over the TypeScript (0.44 and 0.51 µs). At the
  bridge's floor: the whole TypeScript body is a few dozen nanoseconds of arithmetic.

Branch `worktree-agent-a12f85750f43519e6` (commit 3f28ae161, not merged) built the batched hypot (`js::hypot2_into`
in format, one crossing per dab) with every module rebuilt. In Chromium it measured level with the per-pixel import:
per move brush 132 → 129 µs, eraser 109 → 97, clone 156 → 150, blur 121 → 129, sponge 100 → 97 (TypeScript 74 to 147);
one call of 100 dabs brush 13.2 → 10.0 ms (TypeScript 3.6). So the hypot crossings are not the moves' gap; the window
copies are. It was left unmerged: no gain on the moves, and it changes every module with only some checks run. The
next lever for paint is the room (WasmSlot.room / take_room, which changes each mode's Rust input). The colour set's
answer copy was not started.

The last two are a decision more than a task: a call whose whole TypeScript is under about 100 ns of arithmetic can't be
made level through any crossing (the fast lane's fixed cost is about 33 ns, plus the numbers it fills). Either such
calls count as resolved at the floor (under 0.1 µs a move), or they go back to the TypeScript, which the parity-first
rule rules out. Cal's call.

### Decisions waiting on Cal (2026-12-21)

- **Copy every shown drawing into vwx.wasm**, not only drawings with Marionette formats (formatWarm.ts warmDrawingReads).
  It would make every export, layers page and held read warm from the moment a drawing is shown, at the cost of the
  drawing's records held a second time in the module (about the file's size again: 50 MB for the Ladybug sample). Today
  the only state it would fix costs at most 1.5 ms once per export (formats.md, Resolved weak points, the cold PDF entry).

- **Rebuild the vendored Revit reader so it keeps the model** (2026-12-22). It hands the page the whole model as objects, 1.6 million small
  arrays on dosymep 2025: about 2.4 s of an 11 to 14 s open is collecting them, and modelToGlb and modelToIfcStep copy the model back in.
  The design: an open limit `holdModel` keeps the model in the module and answers `solid_shape: true` in place of each body (the drawing
  only asks whether there is one); `heldGlb()`, `heldIfcStep()` and `dropHeld()` work on the held one, and `heldGlb` takes the detail
  pass's replaced elements. `scripts/rvt-wasm.sh` rebuilds it, but clones rvt-rs v0.27.0 from GitHub (this Mac has only v0.15.0), a
  download that needs Cal's yes. The converter drops the bodies early since 2026-12-22 (import.md); the editor can't yet, as its
  detail pass reads them again.

### Other offenders, one by one

- **vwx op 737 (partUvs)**, once listed as a mismatch, was the check's: it gave the module a random outline flag and the TypeScript always `false`. Both now get the same flag, and the check passes (2026-12-21).
- **Branch writeDocument** (media.md): 153 against 87 ms on 9.9 MB. Snappy compression takes 92 ms in the module; the lever is a faster, bit-identical compressor.
  Done 2026-12-22 for vwx's Snappy (`web/packages/vwx/rust/src/snappy.rs`, compress_into): each table entry holds the four bytes beside the position, so a candidate is compared in the table and the input is read only where a copy runs. Every .vwx save, and the vwx writes of other formats, pay for it. Median of five, fresh processes, old against new module: the 54 MB .vwx write 293 to 149 ms (open 83 both, peak 641 to 643 MB); a 388 KB .vwx 5 to 5 ms; a 25 MB RVM file's write 192 to 189 ms. The gain is on incompressible blocks: a native bench gives 230 to 100 ms on the 54 MB .vwx and 36 to 37 ms on the compressible 25 MB file. Same bytes: 145 public samples as raw blocks, and 12 .vwx files written through the flow, all with the same output hash.
- **Physical sky** (render.md): resolved, 10.8 against 17 ms in Chromium (it was the engine measured, above).
- **Colour modes diffusion and HSB** (raster.md): `js::max`/`js::min` calls and a Float32 round on every store.
- **Patch wizard, Compare Cable List, DMX patch** (theatre.md): the time is in TypeScript-side sorting (`localeCompare`), Maps and Sets around a cheap module call.
- **Vectorworks open, the first export's warm-up, the worksheet cold decode, cold PDF on small sheets** (formats.md): first-call and whole-flow costs, where the TypeScript share or the packing of every record is the lever.
- **Studies' per-frame cost** (tide chart, shadow plan; studies.md): the module and the TypeScript cost the same, because both spend the time in the engine's sin, cos and pow (about 70 calls per tide height). Rust copies of those functions were weighed and left out: they would save only the call into the engine, a few ns, and the engine's own trig differs between builds (Chrome's sin and cos are not fdlibm's), so the same bits everywhere can't be promised. The lever is fewer evaluations: the sun and moon places for a frame's instants worked out once and kept.
- **Record graph bullets** (formats.md: record type lookups, splicing, object info, attached records): their values are already in Rust; what's left is the editor's JS objects, which Rust can't hold.

## Teams

The section teams of 2026-12-21 work family by family, with the brief in their report trail. When the index's Weak points column reads 0 everywhere, this page is done.
