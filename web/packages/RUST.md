# The packages in Rust

Each format package is being ported to Rust, one at a time. A ported package keeps its TypeScript and adds a crate
that does the same work step for step, built to WebAssembly. The package runs the WebAssembly once a program hands it
the module, and its TypeScript until then, or if the module ever traps. Both give the same values to the bit: the
same numbers (`Object.is`, so `-0` and `NaN` too), the same strings, the same objects with their keys in the same
order, and the same error messages. A program that never hands over a module sees no change.

`@rodeo.build/off` is the reference port: [off/rust](off/rust), [off/src/wasm.ts](off/src/wasm.ts),
[off/src/index.ts](off/src/index.ts) and [off/src/offWasm.check.ts](off/src/offWasm.check.ts). Copy its shape.

[RUST-COVERAGE.md](RUST-COVERAGE.md) lists, export by export, which public functions outside vwx and archicad are routed
to their module, which have Rust that stays unrouted (and the timing that kept it so), and which run only in TypeScript.

## Layout

```
packages/<name>/
  rust/Cargo.toml        rodeo-<name>: cdylib + rlib, depends on rodeo-format (and other rodeo-* crates) by path
  rust/src/lib.rs        `pub fn call(op, input)` naming the operations, then `rodeo_format::exports!(call);`
  rust/src/<module>.rs   one Rust module for each TypeScript module ported, in the same order of steps
  rust/built.json        written by the build: what <name>.wasm was built from
  <name>.wasm            the module, kept in git (building the editor or the packages needs no Rust)
  src/wasm.ts            `export const wasm: WasmSlot = wasmSlot();` the package's slot for the module
  src/index.ts           exports `wasm`, and routes each ported function (below)
  src/<name>Wasm.check.ts  the module against the TypeScript
```

`packages/Cargo.toml` is the workspace: every `<name>/rust` is a member (vwx/rust/csg, the booleans, builds on its
own). [format/rust](format/rust) is `rodeo-format`, which every crate builds on:

- `value.rs`: `Value`, what crosses between TypeScript and Rust. Its tags are listed at the top of the file. Build
  objects with `Obj::new().set("key", v)`. Use `.set_opt` for the TypeScript's `...(x ? { key: x } : {})`, where a key
  is left out rather than set to undefined. Use `Value::Nums` for a `number[]`, and `Value::F32s`, `Value::Bytes` and
  the rest for typed arrays. Keys come out in the order they were set; integer-like keys come first, as in any
  JavaScript object. A key is a `Key`: a `&'static str` the crate names costs no allocation, so name keys with
  literals; a key made from the file's data is a `String` (`.set(name.clone(), v)`, or `(k.into(), v)` when building
  `Value::Obj` from pairs). Going in, a plain `number[]` crosses packed as `Value::Nums`, which `.at(i)` does not
  index: read a number list with `.nums()` (any form it comes in; on a `Value::Arr` it gives NaN for each entry that
  is not a number rather than `None`, so match `Value::Arr` first where a list may hold other things). An operation's whole input, when it is numbers
  alone (`[sides, faces]`), is unpacked for it by wasm.rs, so `input.at(i)` reads its arguments.
- `js.rs`: JavaScript's own rules where Rust's differ. Use these, never Rust's own, wherever the TypeScript does the
  same thing:
  - numbers: `round` (`Math.round`), `min`, `max`, `min_of`, `max_of` (NaN and -0 as `Math.min`/`max`), `sign`,
    `trunc`, `rem` (`%`), `to_int32` (`| 0`, `>> 0`), `to_uint32` (`>>> 0`), `hypot`, `hypot2`, `hypot3`;
  - Math's inexact functions: `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, `sinh`, `cosh`, `tanh`,
    `asinh`, `acosh`, `atanh`, `exp`, `expm1`, `log`, `log1p`, `log2`, `log10`, `cbrt`, `pow` (and `**`). In
    WebAssembly these call the engine's own Math function, so the numbers match in every browser; never call
    `f64::sin` and the rest. `sqrt`, `abs`, `floor`, `ceil` and `fround` (`x as f32 as f64`) are exact in Rust;
  - text to numbers: `to_number` (`Number(s)`, `+s`), `parse_float`, `parse_int(s, radix)`, and `numbers(line)` for
    `line.split(/\s+/).map(Number)`;
  - numbers to text: `num_to_string` (`String(n)`, `` `${n}` ``), `to_fixed` (`n.toFixed(d)`), and `push_num` /
    `push_fixed` to append them to a String a writer is building (no String per number). See "Printing numbers" below;
  - strings: `trim`, `trim_start`, `trim_end`, `split_ws` and `split_ws_iter` (`split(/\s+/)`), `words`,
    `split_lines` (`split(/\r\n|\r|\n/)`), `is_space`, `utf16_len` (`.length`), `latin1`
    (`String.fromCharCode(...bytes)`);
  - bytes to text: `decode_utf8` (`new TextDecoder().decode`), `decode_utf16`, `decode_utf16_keep_bom`
    (`ignoreBOM: true`); `text::decode_text`; and `text::decode_latin1`, format's `decodeLatin1`, for
    `new TextDecoder("latin1")` or `"windows-1252"`: browsers give windows-1252 for those, Node gives C1 controls for
    0x80 to 0x9f, so the TypeScript uses `decodeLatin1` too and both agree everywhere;
  - bytes: `dataview_u16`, `dataview_u32`, `dataview_u64` (a DataView read, with its RangeError's message past the
    end), `subarray` (clamped, negative from the end); `string_from_utf16` for a string with a lone surrogate;
  - arrays: `at` and `index_of` (`arr[n]` for a number n: a fraction, a negative number or one past the end is
    undefined), `slice` (`arr.slice`), `slice_str` (`s.slice` by UTF-16 units), `map_key` (a number as a Map or Set
    keys it: NaN one key, -0 as 0).
- `earcut.rs`: earcut 3.0.1 exactly. `geometry::triangulate` is format's `triangulate`.
- `tree.rs`: `tree_top(parts, instances, shapes)` is format's `treeTop` (also re-exported by `@rodeo.build/vwx/meshFile`)
  on the output Values, grouping by each item's `group`; `placement_of` (`placementOf`, a row-major 4 × 4 as 12
  numbers) and `det3`. Use them rather than writing a crate's own.
- `json.rs`: `parse` is JSON.parse on UTF-16 units (the same texts accepted and refused, numbers as Number reads them,
  an object's keys in JavaScript's order: array indexes first, then as written, a repeated key in its first place with its
  last value) into `J`; `stringify` is JSON.stringify; `js_order` sorts entries into JavaScript's key order. A crate
  that reads JSON uses it rather than writing its own.
- `polyclip.rs` (with `splay.rs` and `robust.rs`): polygon-clipping 0.15.7 (`union`, `intersection`, `xor`,
  `difference` on `MultiPoly`s; a Polygon is a MultiPoly of one), on splaytree 3.2.3 and robust-predicates' orient2d,
  step for step, the same rings and errors to the bit (format/src/polyclipWasm.check.ts). A reader that clips uses it.
- `js::sort_by`: V8's Array.prototype.sort (TimSort), the comparator called on the same pairs in the same order. Use
  it where the TypeScript sorts with a comparator that may tie or disagree with itself; Rust's own `sort_by` gives the
  same order only for a consistent comparator, and may panic on one that isn't.
- `wasm.rs`: the entry points and the allocator. A crate only writes `rodeo_format::exports!(call);`.

Readers that use @rodeo.build/codecs (zip, zlib, gzip, XML, OLE compound files, TGA, PNG and the rest) take
`rodeo-codecs = { path = "../../codecs/rust", default-features = false }` and call its modules directly:
`rodeo_codecs::flate::inflate`, `unzip::unzip`, `xml::parse_xml`, `picture::picture_of`, and so on. Which of
codecs' functions index.ts routes to codecs.wasm, at what size, and why the rest stay TypeScript is in its comments;
`src/tailWasm.check.ts` checks the routed ones.

When the TypeScript does something JavaScript-specific that is not in js.rs yet, add it to js.rs with a probe operation
(format/rust/probe) and a comparison in [format/src/wasm.check.ts](format/src/wasm.check.ts). Don't write it again in
your crate.

### Printing numbers

`js::push_num` (and `num_to_string`, json.rs's numbers) is String(n) byte for byte, and every writer whose text is mostly
numbers (PLY and STL text, glTF's JSON, OBJ, STEP, IGES, IFC, DXF) spends most of its time there. It is in
[format/rust/src/num_text.rs](format/rust/src/num_text.rs), three ways to the digits, cheapest first:

- a whole number below 2^53 is its own digits;
- a decimal with at most about 15 significant digits, from 1e-6 up to 2^47 (most CAD coordinates), comes from one
  multiply, one rounding and one division: with P the most places for which a × 10^P stays below 2^51, n =
  round(a × 10^P) is the only whole number that can read back, and `n / 10^P == a` (both exact doubles, rounded once, as
  reading the text is) tells whether it does. Its trailing zeros come off by multiplying with 5^k's inverse mod 2^64,
  no division. The proof is in `short_decimal`'s comment;
- the rest (17 significant digits, below 1e-6, from 2^47 up when not whole) go to Ryu (ryu.rs), whose three
  64 × 128-bit products are two 64 × 64 products made from 32-bit halves (Ryu's own mulShiftAll64): WebAssembly has no
  wide multiply, and Rust's u128 one is a call to compiler-builtins' 128 × 128 multiply.

The text is made in a 48-byte stack buffer, eight digits a store (`eight`: two lanes of four digits split into digits
with multiplies, no table), and appended with `wasm::push_ascii`: the 32 bytes checked to be ASCII and copied whole,
then the String cut back. In V8 a copy of a varying length (`push_str`, `copy_from_slice`) is `memory.copy`, a call
into the engine of about 5 ns, and `str::from_utf8` another 4 to 5: on a short number that was most of its time. So
in a hot printer, write fixed-size pieces and let a later store or the final length cut off what is not wanted.
push_fixed's text goes out the same way, and so does `js::push_decimal` (n × 10^-places with the fraction's trailing
zeros off, for a writer that has already rounded to a whole number of millionths: the DXF writer's `num`).

Measured 2026-12-14 (a million numbers of each kind, warm, best of 5, in the module against V8's own String(n)), ms:
whole numbers 8.5 against 15.8 (27.5 before), CAD decimals with up to six places 22 against 76 (65), three places 24
against 76 (42), float32 values 30 against 262 (98), random 17-digit doubles 27 against 85 (92), doubles from random bits
37 against 101 (111). [format/src/floatPrint.check.ts](format/src/floatPrint.check.ts) holds it to String(n) on every
edge (both sides of 1e21, 1e-6 and 1e-7, every power of 2 and of 10 and their neighbours, subnormals, the bounds between
the three ways), ten million doubles from random bits and ten million CAD-like decimals (about 20 s), and prints that
table.

In the writers (2026-12-14, ms warm, before and after, TypeScript in brackets): PLY text of 11,112 triangles in pieces
of one 12.3, now 5.27 (14.4); glTF 10,000 meshes of 9 numbers 13.0, now 6.09 (24.2). PLY's text gates came down from
30,000 numbers unwarmed, 180 warm and 36 a piece to 20,000, 27 and any piece (fresh Node and fresh Chromium both);
glTF's unwarmed gate stays, as Chromium's first call still loses below it.

## Porting rules

1. **Step for step.** Same loops in the same order, same arithmetic in the same order, the same intermediate values.
   `a * b + c` stays two roundings: don't use `mul_add`. Don't simplify `x / 2` to `x * 0.5`, or reorder sums.
2. **Same outputs.** Every field the TypeScript sets, in its order, with its type: a `number[]` is `Value::Nums`,
   a `Float32Array` is `Value::F32s`, a missing key stays missing (`set_opt`), and `undefined` set on purpose stays
   set (`Value::Undefined`). Strings are the same characters. Maps and Sets iterate in insertion order, so keep a
   `Vec` (with a `HashMap` of indexes beside it if you need lookups). Never build output by iterating a `HashMap`.
3. **Same errors.** Where the TypeScript throws `new Error("...")`, return `Err` with the same message, numbers
   printed with `num_to_string`. Where the TypeScript would fail by accident (an index past an array's end giving
   `undefined`, then a TypeError), match the values JavaScript gives (`undefined` read as a number is NaN) if the
   TypeScript carries on. If it crashes, a panic is fine: the module traps, and the slot falls back to the
   TypeScript, which throws its own error. Where the input is fine but the module can't give it to the bit (a name
   with a lone surrogate that must become a key, text in an encoding only the engine decodes), return
   `Err(rodeo_format::wasm::to_typescript("why"))`: the slot gives `NO_WASM` without a trap, and the TypeScript
   reads it. A crate passing on another's errors keeps these with `is_to_typescript`.
4. **JavaScript's semantics.**
   - `array[i]` past the end is `undefined`.
   - `Number(undefined)` is NaN; `NaN | 0` is 0.
   - Comparisons with NaN are false.
   - `sort` is stable: use `sort_by`, never `sort_unstable`. A comparator giving NaN counts as equal. Where the
     comparator can disagree with itself (floating-point near-ties, NaN), use `js::sort_by`, which is V8's own sort.
   - `sort()` with no comparator sorts by text, so `[10, 9, 1]` sorts to `[1, 10, 9]`.
   - Integer maths past 2^53 is not exact in JavaScript: use f64 wherever the TypeScript does.
   - `>>`, `<<`, `&` and `|` work on 32 bits after `to_int32`. `>>>` uses `to_uint32`.
   - `String.length` and `charCodeAt` count UTF-16 units, not bytes.
5. **Input sizes.** Never `Vec::with_capacity(n)` with a count read from the file. JavaScript arrays grow as they're
   filled, so a corrupt count only fails when the data runs out. Cap any reservation at what the bytes left could
   hold.
6. **Speed.** WebAssembly is only faster if the crate avoids what JavaScript's engine makes cheap:
   - no `String` for each number or key (parse slices, key hashes by bits);
   - no `Vec` for each line or record where an iterator or a reused buffer will do;
   - nothing formatted with `format!` in a hot loop.

   Time the module against the TypeScript in the check. It should be faster on a big file. If it isn't, profile it
   natively (a scratch binary on the rlib, run under `sample` on macOS) before guessing.

   A route check times a fresh instance's first call as well as warm calls, and a gate sized on warm numbers alone is
   wrong: an import or a first build is a first call, and wasm.ts starts an instance afresh once it has been idle for
   1.5 s (IDLE_RENEW_MS) after a call that left its memory past 64 MB holding nothing (2026-12-15: before, straight after
   the call, so every call of an import's burst paid the memory again: 19 to 26 ms against 6 to 9 for the same call on
   the same instance, 8 calls of a 64 MB answer in Chromium 209 ms against 105). Time every first call from a collected heap (`node --expose-gc`, `gc()` just
   before) with nothing from an earlier run still held, and instantiate from a module compiled once (as the slot
   renews it): cityjson's first call on a 27.6 MB file measured 1,206 ms against the TypeScript's 735 while the
   TypeScript's own answer was still held, and 767 against 753 from a collected heap (2026-12-12, cityjsonRoute.check.ts).
   Growing a fresh instance's memory itself is cheap (1.2 GB in 35 ms). Keep the best of three first calls a side, each
   its own fresh start: one is a single sample, and where the sides are within a few per cent it decides the gate by the
   noise. Every route check under packages/ but archicad's (a fresh process a run) times them so, run with
   `node --expose-gc --import tsx` (2026-12-12).

   A routed input wins both ways, with one tolerance: one the module wins warm by 20% or more may take up to 5% longer
   on its fresh first call than the TypeScript's (both the best of three), since a session's instance grows once and
   every later call in it runs warm. Nothing else is relaxed, the check prints each input that passes on it (today
   vwx's made-up 20,000 extrusions only, first call 216 to 220 ms against 217 to 220, warm 1.35 to 1.40 times
   faster), and no gate is widened on it.

   **First calls and warming (2026-12-14).** A "first call on a fresh instance" above is a renewed instance of a module
   whose code an earlier call compiled: V8 keeps compiled code with the compiled module, and even with modules compiled
   from the same bytes, so that instance's first call skips compiling. A program's real first call does not: V8 compiles
   each function lazily, the first time it runs, on the calling thread, 1.6 to 5 ms on a tiny input in Chromium
   (dxf.wasm 4.9 ms on one line, against read.ts's 1.2). Neither compile hints (a custom section, flag-only in Chrome
   156) nor Chrome's code cache (TurboFan code only, never the lazily compiled Liftoff code) helps. What does is warming:
   a package gives its slot warm-up calls (`wasm.warmWith(calls, here)`, tiny inputs that run the op's usual code), the
   editor runs them on a worker's instance of the same compiled module while the user is choosing (a picker, an export
   dialog, files dragged over the window; web/src/app/formatWarm.ts), whose compiled code the page's instance shares,
   then `markWarm`, then `warmHere` in an idle moment (the engine's wrappers and the coders, 0.7 to 1.1 ms). The worker
   runs the calls over and over for `WARM_HOT_MS` (20 ms, format's `warmModule`), long enough for V8 to optimise their
   hot functions in the background; optimised code is kept with the compiled module too, so the editor marks the module
   hot (`markWarm(module, true)`, read by `wasm.hot(op)`) and a gate may then route big inputs whose compiled-only first
   call would lose. V8 swaps in optimised code only at a function's next call (no on-stack replacement for wasm), so a
   hot loop over a big input does best split into an `#[inline(never)]` function a block (gltf write.rs `block`): an
   unwarmed first call then reaches optimised code partway. The File › Export submenu warms glTF and PLY as it opens
   (`warmExports`), since Export glTF asks nothing before it writes. A gate may
   send small inputs to the module once `wasm.warm(op)`; until then its size gate is set from fresh starts on both sides,
   in Chromium and in fresh Node processes (the larger of the two). A route check with a warm gate times the routed call
   unwarmed (a fresh process's first call, the module never warmed: the size gate, held to the rule above), warmed (a
   fresh process's first call after `warmHere`: every input the warm gate routes must win against the TypeScript's
   fresh first call, or be level to `LEVEL_MS`, 0.05 ms, and warm likewise) and, where it helps, reused (a fresh
   instance of a module compiled and run before, in the same process). kmlExportRoute, shapefileExportRoute,
   gltfExportRoute and plyExportRoute do so; dxfReadRoute times in one process, a module of the bytes with a custom
   section of its own added (`coldModule`) standing for the unwarmed one, since V8 shares compiled code between modules
   of the same bytes. formatWarm.check.ts (web/src/app) checks the warm-ups and `warm(op)`. Warmed gates on 2026-12-14:
   kml and shapefile every size, dxf 4 KB of entities, glTF every scene with a mesh, PLY binary 90 numbers and text 180.
   gltfExportRoute and plyExportRoute also time a compiled state (warmHere alone) and a warmed one (warmModule,
   markWarm(module, true), warmHere) and allow no tolerance.

   **Early warming (opt-warm-early, 2026-12-17).** A read's module is warmed before its file's bytes arrive, wherever the
   file's name is known: app.ts's openNamed (File > Open's picker, a drop with no drawing open, Open Recent) and openDropped
   (a drop on an open drawing) call `warmFormatOf(name)` before the bytes are read, and the File > Import menus warm before
   their pickers (dxfImport.ts). A drag gives only types, so dragenter warms the recent formats and the types it names (as
   before). The start screen warms at idle, after the first paint: `warmStartFormats()` (main.ts, after App.start) warms the
   three most recent formats, or vwx, dwg and dxf for a user with none (startFormats). One promise per format (warmFormat's
   `warming` map), so a second ask starts no second warm-up (formatWarm.check.ts). A read never waits for a warm-up: a read
   that comes before it has finished takes the cold route, and the cold gates (dxf's SLOW_BYTES 2 MB, dwg's 2 MiB) decide
   only then. Measured in Chromium (fresh contexts, a drop of the file, 5 runs each, with the start screen's lead time): a
   DXF of 92 KB is read by dxf.wasm (one op 7 call) when the drop comes 3 s after the start screen shows, and when it comes
   at once the warm-up's own calls (ops 150 and 7) run in the read's window and the read goes cold (one run in five read
   after them and went to the module). The 22 KB DWG stays in the TypeScript either way (warm gate 32 KiB). **Gates at 0 (opt-small-cad, 2026-12-17):** the
   warm gates for DWG (`DWG_WARM_MIN_BYTES`) and DXF (`WASM_WARM_MIN_ENTITY_BYTES`) are 0, so a warmed module reads every
   drawing of either format: the route checks prove the Rust wins or is level at every size (dwgReadRoute, dxfReadRoute,
   with each file routed and the guards in each check). The cold gates (2 MiB, 88 KB) still decide a read that comes before
   the warm-up. Chromium A/B on interleaved runs (opt-small-cad's `ab-interleave.sh`) could not separate effects under about
   15 ms at the machine's load; the 6.5 KB DXF's first open is the open point (RUST-COVERAGE.md's parseDxf row).

   vwx warms the same way, once a drawing is shown rather than while the user chooses (formatWarm.ts's
   `warmDrawingReads`, called from app.ts's present): its warm-up calls (vwx/src/warm.ts, `warmWith(calls, here, ops)`,
   the ops named since making the calls costs something) read a made-up drawing held under its own id, never the
   user's, and that drawing is made a few edits at a time in idle moments. A read of the held drawing also needs the
   module's copy of it (HeldMirror, op 704) and its tree (built by the first read that walks it): for a drawing whose
   reads then win, the editor sends the copy 2 MB at a time (Model.heldMirrorInSteps) and builds the tree
   (HeldMirror.build) in later idle moments, and a gate reads `HeldMirror.built` beside `wasm.warm(op)`, since a first
   call that builds the tree loses where one on a built tree wins. Copying a big drawing grows the module's memory, which
   V8 counts towards collecting the page's heap: such copies wait for idle moments with room. vwxWarmRoute.check.ts
   times every Marionette read warmed, warmed then edited (the tree dropped) and unwarmed in fresh processes, and
   RUST-COVERAGE.md's vwx section has the numbers. Warmed gates on 2026-12-14: marionetteNodes from 4,000 records,
   marionetteNodeAt from 25,000, marionetteWires and marionetteNetworks from 10 nodes (100 unwarmed or after an edit).
   An edit sends the module only the records it changed (op 705) and drops its tree; the editor follows the drawing's
   edits and, once none has come for 500 ms, builds the tree again in an idle moment with room for it (warmDrawingReads,
   for any drawing the module holds, so the held exports and recalculateWorksheets find it built too). held_doc.rs keeps
   the tree an edit lets go of, with the records the edit took out, until the next build frees it, so the edit never
   pays for freeing it.

   What the module gives back has to become JavaScript objects on the other side, and that costs about as much as
   the TypeScript spends making them. A reader whose work is mostly making many small objects from little parsing (a
   DWF sheet of simple polylines) can't win, however fast its Rust: keep its TypeScript in the editor and say so on
   its ledger page. Typed arrays (`Value::F32s`, `Value::U32s`, …) and flat arrays of numbers cross almost for free;
   a reader that sends a flat form and expands it in TypeScript (shapefile's compact.ts) wins where objects would not.
   Each object key crosses once whatever the number of objects (value.rs numbers its later uses), and each object's
   key list (its shape) crosses once too: wasm.ts makes the many objects of one shape with one compiled object literal,
   about eight times as fast as setting their keys one by one. That halved what objects cost (DWF's 60,000 polylines
   65 ms from 127, cityjson's big file 0.95 s from 1.7 s), but such a reader is still about level with its
   TypeScript at best. value.rs finds an object's shape by where its keys' text lies, with no hashing, when the keys
   are the crate's own `&'static str`s (encoding DGN's largest public sample natively: 6 ms from 17), so name keys
   with literals, not a `String` made per object.

   The crossing itself, measured 2026-12-12 (`format/src/wireBytes.check.ts` holds the bytes to a frozen copy of the
   coders as they were, and with `WIRE_PROBE_OLD` set to an older rodeo-format-probe build, value.rs's bytes to that
   build's): wasm.ts writes text of 64 units or more with `TextEncoder.encodeInto` (a 27.6 MB text crosses in 5 ms,
   not 169), finds an object's shape from the last shape that began with its first key and writes common shapes'
   values with a compiled writer (300,000 objects of a writer's shapes: 96 ms, not 150); value.rs reads valid UTF-8
   with `from_utf8` rather than the lossy walk, and copies number runs and typed arrays as one piece (wasm.rs's
   `le_bytes` and `from_le_bytes`). What is left is objects: making them in JavaScript (the decoder's compiled
   literals) and walking them in Rust. A big input of many objects (pdf 210's 200,000) still costs about 300 ms to
   cross in, so send what the crate reads (ifc's `layerObjectOf`), or flat arrays, not the editor's objects whole.
   The encoder's cost per key and per shape (2026-12-16, format 0.2.1, branch `opt-wire`):
   a key number is one lookup in a table that outlives the encode (`keyRecords`: its epoch and number, so a key is
   numbered once per encode and its text written then), and a shape met again in the encode is one join and one lookup
   (`shapeByIds`, one `Written` per shape so its compiled writer is made once). The bytes are the ones `wireBytes.check.ts`
   holds to its frozen copy (20,141 values). Measured in Node on a quiet machine, interleaved with the base encoder, 11
   objects of 12 distinct keys each: 12.1 to 9.9 µs per encode (-18%); the same 11 objects of one shape: 3.42 to 3.12 µs
   (-9%); one object of 129 keys: 5.15 to 5.19 µs (level). The first header of an encode is a lookup per key in a table
   that persists across encodes: a table cleared per encode (the base's) was measured no faster on distinct shapes.
   Typed arrays (2026-12-17, branch `opt-glue-objects`): `putView` finds a view's code without a closure (a Uint8Array
   first) and copies a Uint8Array as it is, byte by byte up to 32 bytes, with no byte view made for it. Node, median of
   41 encodes, base against branch: 100,000 objects {typeId, kind, 40 to 89 bytes} 15.6 to 13.3 ms, 25,000 Float64Arrays
   of three 2.4 to 1.85; number lists, strings and objects of numbers level. Not kept: a cache of strings already
   written in the encode (repeated type ids copied from where they were written): 15.6 to 9 ms on those objects, but
   10% slower on unique strings of 20 to 40 units, whatever its gate. Where the losing ports' time goes, measured
   then: censusJt's TypeScript walks 120,000 elements in about 1.3 ms, less than encoding their 36-unit type ids alone,
   so no crossing of the JtFile can win; gdtf's loss was its Rust (format!, replace, a String per number: about a
   quarter of the call in dlmalloc), fixed in write.rs, not in the glue.
   Two shared costs found the same way (profiled with a module built unstripped into a scratch target,
   `CARGO_PROFILE_RELEASE_STRIP=none`, so V8's CPU profile names the Rust functions): format's `utf16_len` decoded every
   char to count UTF-16 units; it now counts on the bytes, eight a step (an ASCII word skipped by one test, continuation
   bytes and four-byte leads counted by popcount), the same count (checked natively against `chars().len_utf16` on 6.9
   million strings of every width at every alignment). And a hand-rolled FxHash (ifc's and step's fx.rs) must finish
   with a rotation (`rotate_left(26)`, as rustc-hash 2): Fx's last multiply leaves the low bits, which hashbrown buckets
   by, depending on few input bits, so a set of similar ids clumps and every probe compares keys. Together with
   join_parts measuring its separator once: ifc's op 100 on 10,000 boxed objects 288 to 251 ms.
   On rvt op 70's input for the 112 KB family (Node, answer 299 bytes): a 44 µs call is 19 µs encoding the input, 4 µs
   decoding the answer, and about 21 µs for the crossing and the Rust. The family stays unrouted. In Chromium (standalone
   page, warm-up first) the family's module call is 0.045 ms against the TypeScript's 0.010 ms, and omar-studio-34's
   (57.6 MB) is 189 ms against 229 (median of five, one call a sample). The module wins the big file by about a fifth,
   and loses the small one 4.5 times: no size gate may be placed under the rule (start-up cost only), so op 70 stays
   unrouted; RUST-COVERAGE's rvt rows have the numbers.
   First calls (measured 2026-12-15 on vwx's held drawing, the Ladybug sample, Node 22 and Chrome for Testing 1248): V8
   tiers a function up between calls, never inside one, so a call that has started runs its Liftoff code to its end. A
   DXF warm-up's first call costs about twice its steady state (index 22 ms against 13, the 3D walk 46 against 26), and
   a 30 million iteration loop takes 82 ms in one call against 30 ms split into ten. Three things did not fix it: build
   opt-level `s` or `z` (vwx 3.4 and 3.0 MB against 4.0; 1.5x and 2.3x slower steady, so opt-level stays 3), the
   `compilationHints` custom section (Node honours it under `--experimental-wasm-compilation-hints`, Chrome for Testing
   1248 ignores it with or without the flag), and warming on small drawings (20 copies of a 0.5 MB sample took the big
   DXF warm from 108 to 75 ms, 200 copies to 69, against 48 steady). Splitting the DXF 3D walk into resumable calls does not fix it (tried 2026-12-15 on op 1117: the walk
   resumes from state the module holds, budgets 1,000 to 20,000 steps, plus a per-Doc forest of the records). Ladybug,
   stop=2 warm-up (5 interleaved rounds, Chromium): one call 47 to 53 ms; 1,000 steps 48 to 49 ms over 15 calls, 2,000
   48 to 56 over 8, 5,000 47 to 49 over 3, 20,000 48 to 51 in one call. The per-call cost settled at about 0.5 ms, so
   the overhead is not the limit. What is left is the first call's own work, which no budget changes: the forest build
   (about 10 ms of walk on a fresh Doc), Liftoff code running the first steps, and the unbudgeted full report that stop=2
   runs. Those three make the warm-up the same 45 to 50 ms whatever the slice. Output stayed byte-identical (Ladybug,
   bedlam-v2, floor-plan, onoken). The change was not kept, so the state holder is not in the tree.

   **Initial memory (2026-12-16).** A first call that grows the module's memory pays a full V8 garbage collection inside
   it (about 1.3 ms in a fresh process: a 9 MB wasm grow, then one allocation, measured it; an ArrayBuffer of the same
   size does not). format's call reserves four times its input in one grow, so a first call on a 1.3 MB input grows
   9 MB. fbx's 8 MB took the 100 × 100 raw grid's first call from 3.0 ms to 1.8 against read.ts's 2.7. That per-crate
   build.rs is superseded: every module now starts with 8 MB from packages/.cargo/config.toml (see Initial memory below).

7. **No crates.io dependencies, no `unsafe` outside wasm.rs.** No threads, clocks, randomness or files. The crate's
   licence is its package's (`license` in Cargo.toml = package.json's).
8. **Fix the TypeScript's accidents; don't copy them.** Where the TypeScript gives a result by accident (a record
   made with `{}` that finds `constructor` on Object.prototype, a count read from the file that runs past the data
   and pushes `undefined`, a comparator that gives NaN), fix the TypeScript (`Object.create(null)`, `Object.hasOwn`,
   a count capped by the bytes left) and port the fixed version. Note the fix on the format's ledger page.
9. **Big outputs.** Everything the module gives is copied into JavaScript. Where a reader's output is huge and
   regular (every face two triangles of a rectangle), give the compact form and let index.ts expand it, as
   vox/src/index.ts does; the model must still be read.ts's to the bit.

   Decoding a big answer is mostly the garbage collector's time, not the decoder's (measured 2026-12-12 on vwx op
   941's 647 MB answer of 100,000 meshes): V8 runs a full collection for about every 64 MB of ArrayBuffers made, and in
   a process holding a drawing each one walks the whole heap. wasm.ts makes short ASCII strings flat (adding them a
   character at a time left cons-string nodes the strings kept: 621 ms to 270 in a fresh process), and a caller whose
   typed arrays never have their `buffer` transferred or read whole can pass `decodeValue(bytes, { oneBuffer: true })`:
   every typed array a view into one buffer made once (the same answer in a process holding the drawing: 2,475 ms to
   442). `format/src/wireBytes.check.ts` decodes every value both ways and writes each back to the same bytes.

   An operation that writes its answer's bytes itself (vwx's op 941, model3d_walk.rs's AnswerWriter) gives them with
   `rodeo_format::wasm::encoded(bytes)`, not `Value::Bytes`: they go out as they are and JavaScript decodes the answer
   straight from the module's memory, so the answer is not copied in the module (to_bytes of a Bytes value) nor out
   to a Uint8Array before the decode (941 on 100,000 made-up sweeps: the process peaks at 3.4 GB, not 4.5, in about the same time). Every decode copies out:
   strings are made, and typed arrays are copied into their own buffers or, with oneBuffer, into one new buffer, never
   left as views into the module's memory, which a later call's growth detaches (`format/src/wasm.check.ts` grows the
   memory after such a decode and checks every array). A crate used as a library gets `Value::Bytes` of them, as before.

   To write an answer as it is made, use format's `value::Writer` (2026-12-18), not a writer of the crate's own: `obj`
   or `obj_static` (a `&'static` key list, its shape then found by the list's address) and then the object's values in
   key order, `arr(n)` or `arr_open` … `arr_close(open, n)`, `map(n)`, the scalars and typed arrays, and `value(&v)` for
   a part that is still a Value, which may be dropped once written; then `wasm::encoded(w.finish())`. Keys and shapes are
   numbered across all of these as to_bytes numbers them, so the bytes are to_bytes's of the value the calls describe and
   the parts need not all exist at once. The Writer keeps its key text (to_bytes borrows the value's), and empties the
   address cache after each `value`: a dropped value's key addresses may be taken by other text. `wireBytes.check.ts`
   writes each of its values through the Writer (the probe's op 57: parts streamed, every third whole by `value` from a
   copy dropped after, arrays counted or opened and closed, some key lists by obj_static) and compares the bytes with
   to_bytes's; with the cache left full it fails.

   **A small call's own cost (2026-12-17).** Below a few hundred bytes of work, a call's fixed cost decides whether the
   module wins: on a one-point GeoJSON text it was about 3 µs against read.ts's 1 to 2 (native JSON.parse). Three parts
   of it are now cheaper, every answer the same bytes and values:
   - **Typed arrays of a small answer.** A new ArrayBuffer costs about 450 ns whatever its size. Decoded without
     oneBuffer, a typed array of 64 bytes or fewer is copied into a scratch buffer and sliced from its type's view
     (V8 keeps an array that small in its own heap: about 130 ns). With oneBuffer, an answer whose arrays fit in 1 KB
     takes them from an 8 KB slab that later small answers share (wasm.ts's POOL), a view each (about 120 ns).
   - **Shape headers.** A shape whose header names every key in full is kept by its header's bytes (HEAD_SHAPES): the
     next answer with that header takes its shape without decoding its keys or making their JSON.
   - **The commonest answer, in Rust.** One object of distinct keys whose values hold no object (value.rs's
     write_lone_object) is written without the tables `Enc` makes for numbering keys and shapes (two hash maps and a
     vector per answer): its keys are all new, so the bytes are write_in's.
   A tiny GeoJSON answer decodes in 0.6 µs, not 1.3; a one-point read takes 3.3 µs, not 4.7. wireBytes.check.ts keeps
   4,000 small answers decoded both ways while more are decoded after them (the slab rolls over) and compares every bit;
   its value.rs echo, through rodeo-format-probe, gives the old probe's bytes for all 20,141 values.
10. **What stays TypeScript.** Writers that take the editor's live drawing (an `EditSession`, the vwx `doc`) and
   anything that needs the DOM or a canvas. Port the readers and the pure functions: bytes in, plain values out.

## The TypeScript side

```ts
// src/wasm.ts
import { wasmSlot, type WasmSlot } from "@rodeo.build/format";
export const wasm: WasmSlot = wasmSlot();

// src/index.ts: route each ported function, keeping its signature
import { NO_WASM } from "@rodeo.build/format";
import { readOff as readOffTs } from "./read.ts";
import { wasm } from "./wasm.ts";
export { wasm } from "./wasm.ts";
export function readOff(bytes: Uint8Array, name: string): MeshModel {
  const model = wasm.call(0, [bytes, name]);
  return model === NO_WASM ? readOffTs(bytes, name) : (model as MeshModel);
}
```

`wasm.call` gives `NO_WASM` when no module is in use, when it trapped, when it handed its input to the TypeScript
(`to_typescript`), or when an input string has an unpaired surrogate (UTF-8 can't hold one). The TypeScript then does
the work. In checks, use `wasm.strict`, which throws in those cases, so a broken crate can't pass on its fallback; a
hand-off throws a `HandedToTypeScript` (from @rodeo.build/format), which a check may count as handed over.

**Module slot: what a module keeps between calls.** A module keeps no state a caller can use after a call unless it
says so. When it does (an open file in pdf, an opened drawing in vwx's `held_doc.rs`), it counts each thing with
`rodeo_format::wasm::hold(n)` when it is kept and `release(n)` when it is dropped (a crate's own change of its table:
`held_changed(before, after)`), and the count is one per module, exported as `rodeo_held()`. wasm.ts starts the module
again in the background once its memory passes 64 MB (WebAssembly memory never shrinks), but only when `rodeo_held`
is 0 (a module without the export counts as 0): a module holding something keeps its instance, and the first call
that leaves it holding nothing renews it. Past 1 GB (`HOLD_CAP_BYTES`) it is renewed even while holding: wasm32
addresses run to 4 GB, but a module that size has little room for its next call and some engines fail to grow well
short of that, so starting afresh (and letting the caller reopen) beats a trap later. A trap renews at once either
way, and a renewal that would replace an instance which started to hold something in the gap before the swap is
not made. Callers already fall back on a lost handle (`the file was closed`, handed to the TypeScript).
A run held for moments, that the caller's next call finishes (archicad's op 464 waiting for its decoded pictures), is
passed `{ comesBack: true }` (`CallOptions`): past 1 GB the module is then started again once nothing is held, not before.
Before the swap the fresh instance's pages are touched, up to 16 MB (`touchPages`: each page's first byte written with
what it holds), so the first call after a renewal does not take their page faults: 2026-12-18, made-up DXF 5,000 lines
after a real renewal, median 8.89 / 9.60 / 10.00 ms touched against 9.33 / 10.66 / 10.91 untouched in three
alternating pairs (the touch itself, 0.8 ms, falls in the idle time the renewal runs in). It is not done in
`warmHere` or `use`: every warmed module would keep its starting 8 MB resident for about 0.3 ms of one call.

**Shape compiles stay at the first object (2026-12-18).** The decoder compiles a shape's constructor at its first
object (`COMPILE_AFTER = 1`), which for a small answer of shapes met once (a DXF file's dictionaries, keyed by its own
names) is most of its warmed first call. Compiling later was measured and is worse: from the third object over all
decodes, dxfReadRoute at ROUTE_FIRSTS=9 had warmed first calls 1.9% slower and warm 2.7% (geometric mean of 117
files, two runs a side alternating) and failed small files (made-up 1 line, lwpolyline_smooth) that pass at 1; from
the second, with warm-ups still at the first, 11% and 10% slower. The objects a shape makes key by key before its
compile and the literal ones after it have different maps, so the readers of those objects turn polymorphic, which
costs more warm than the compiles saved. A template object cloned (`{...t}`, then its values set) keeps one map
without a compile and costs 40% less for a new shape, but 6 to 9 times as much per object warm.

A per-shape count was tried too and dropped (2026-12-18): value.rs wrote a new tag 21, tag 18 with the shape's object
count first (back-patched at the end of the write), and the decoder made a shape of fewer than COMPILE_COUNT objects key by
key for the whole answer the first time the process met it, compiled it the next time, and compiled every shape during
warmHere. kiosk-alum-375's answer has 18 shapes of 1 to 156 objects; the warm-up compiles the big ones, and the count cut
the first routed call's compiles from 12 to 0 or 1, but that call was no faster (fresh Node processes after warmHere,
seven a side, medians: 4.45 ms before, 4.72 at a count of 8, 4.66 at 32; kiosk-feeder-cup 7.73, 7.78, 7.93), and the
second call was 0.3 to 0.5 ms slower (the compiles moved there). dxfReadRoute over 117 files at ROUTE_FIRSTS=9 (count
1 only, two runs a side alternating) was level: warmed first calls 0.573 and 0.572 of read.ts's, warm 0.507 and 0.511.
A compile after the warm-up's is about 15 µs, and a shape's few objects made key by key save no more than that. The patch
was not kept in the tree.

**Allocator trap (9l2).** format's `doubling` (wasm.rs) doubles the memory at each grow while the doubled reserve fits;
past 2 GB it cannot, so `double` now takes the memory up to the 4 GB maximum (less 16 pages) in one grow. Before that,
dlmalloc grew in small steps and each `memory.grow` past 2 GB was a full V8 garbage collection: vwx's kept walk at
185,000 sweeps ran 22 minutes in it. A module that holds 2 GB or more now sits at about 4 GB. When a module traps with
`unreachable` at the 4 GB ceiling, the cause is its memory per object, not the allocator.

**Allocator growth past 256 MB (2026-12-16, e6ad2150e).** Doubling at every grow held up to twice a read's live bytes: archicad op 464 on ac28jp.pla (287 MB) had a 1606 MB memory.buffer for 796 MB live. Now the memory doubles up to 256 MB, then grows by 1/32 of itself (at least 8 MB), and from 2 GB on takes the rest in one grow (the trap above). ac28jp's memory: 848 MB (1/16 steps gave 857 MB, a 64 MB reserve cap 878 MB). ger30 (233 MB) is unchanged at 739 MB. Speed (Node, fresh processes, the old module from 98ca7fd65 against the new, same JS): ac28jp first 1843/1848/3245 against 1861/1875/1883 ms, warm 1666/1717/1919 against 1642/1695/1702; ger30 first 1794/1835/1758 against 1718/1764/1846, warm 1597/1587/1587 against 1535/1572/1609; aut30 first 986-1058 against 969-989. No loss found, so 1/8 and 1/4 steps were not tried. The Chromium worker timing is not taken here (ger30 lost there at the 240 MB route cap; see pln.md).

**Call input memory (2026-12-17, opt-call-mem).** A call's Uint8Array arguments of 64 KB and up (`HOLE_MIN`) no longer copy into the message and again into the value. wasm.ts gives each its own `rodeo_alloc` room and writes the room's address into the message; value.rs's tag 20 (`from_message`, `wasm::take_room`) takes the room over as the `Value::Bytes`. Before, the bytes were copied into the message and again by `from_bytes`, so a 287 MB file held two copies while it was parsed. The reserve is 4× the input in one grow, capped at 256 MB, as before, but now counts the room bytes too and is taken after the parse (a reserve on the scratch alone made ac28jp's first call 18% slower). A single grow of 128 MB or more by one allocation is not doubled (`SKIP_DOUBLE_GROW_PAGES`, 2048 pages): the input's room takes the 241 MB it needs, not 483 MB. Smaller grows still double (wasm.check's 40 MB grow past 64 MB relies on it; a 16 MB threshold broke that check). Peak memory.buffer MiB, op 463 stop 0 (the input in, nothing parsed): ger30 (233 MB) 739 → 241, aut30 (144 MB) 560 → 152, ac28jp (287 MB) 848 → 295. Whole op 464 (Node, fresh process): ger30 739 → 675, aut30 560 → 408, ac28jp 848 → 775. Medians of 5 first calls, base against new: ger30 1971 → 1928 ms, aut30 1227 → 1235, ac28jp 688 → 591; dwg mock2 (2.4 MB, parseDwg) 10 pairs: 177 → 166. Node only; the editor's Chromium worker is not timed here. Without the skip-doubling (Z4), the stop-0 peak stays 483 MB and the whole-op peak is 739 / 560 / 762 MiB: ger30 and aut30 get no gain, so the skip is what carries the win. A reserve of only the scratch's bytes (no reserve for a file input) made ac28jp 18% slower, the reason for the reserve on the whole input.

**Kept strings, wire version 2 (2026-12-18, opt-model-reads).** An answer's repeated strings cross once. value.rs's
writer (and vwx's model3d_walk AnswerWriter, which writes the same bytes by hand) decides each string of 4 to 1024 UTF-8
bytes through `value::KeptStrs`: past the answer's first 64 such strings (`KEEP_AFTER`: a small answer pays a count and
makes no table), a string goes in full (tag 5) the first time its slot sees it, kept (tag 21) the second, and by its
number (tag 22, 5 bytes) after. The table is 1024 slots, one string each with its hash, the newest taking a slot over:
an answer's unique ids cost a hash (the length and the first and last 16 bytes, 8 at a step) and a compare of hashes,
nothing grows, and a repeated string that loses its slot is kept again later. Both readers (value.rs's Reader, wasm.ts's rValue) number kept strings in the order read, so any
rule the writers follow reads the same; the TypeScript writer keeps none. An answer is never longer than before. Decoded,
every use of a kept string is the one JavaScript string, decoded once. Every module was rebuilt for it.
`format/src/wireBytes.check.ts` echoes kept strings through value.rs (and value.rs's own bytes through it again, the
same bytes), and checks a list of one string's exact size and that strings outside 4 to 1024 bytes stay in full.
Measured on vwx's object lists (Ladybug 2018, 15,946 objects): the answer is 2.55 MB, not 3.69; native encode into a
reused buffer 2.5–2.8 ms with no kept strings, 2.8–3.1 with them (3.3–3.6 when the hash read the whole string and the
slot compared bytes first; to_bytes's timings swing 2 to 8 ms with the new buffer's pages, so time `write` into one
buffer), decode in Node 19.8 → 9.9 ms; every layer's op 1090 warm in Node 31–35 → 21–24 ms (bedlam-v2 16–19 → 14, onoken
20–22 → 17). A first try kept every such string in a growing hash map: its inserts for each unique id took the encode
to 9 ms and the op 1090 gain to nothing. Also: `to_bytes` hands back an answer's unused room past 1 MB (a doubled Vec
held up to twice its bytes until the next call; the shrink is in place, no copy).

**String lists, wire tag 23 (2026-12-18, opt-wire-raw).** An array of 8 or more items that are all strings goes from
the TypeScript as one list: its count, its UTF-8's byte length, each string's UTF-16 length, then every string's UTF-8
from one `TextEncoder.encodeInto` of them joined (wasm.ts's `putStrings`). value.rs's Reader splits the text by those
lengths (a UTF-8 lead byte gives a character's width; four bytes are two units) into the same `Value::Arr` of
`Value::Str` that tag 6 holding 5s gives, and wasm.ts's decoder reads it too. Before, each string under 64 units went
through putStr's loop one character at a time: op 151's string table on Ladybug 2018 (16,381 strings, median 36
characters) took 5.9 ms of a 6.5 ms encode. Now that encode is 1.5 ms (onoken 1.9 → 1.1). The bytes of each string are
what putStr writes for it: an unpaired surrogate is U+FFFD and sets `lone`. A list where one string ends in a high
surrogate and the next starts with a low one (they would pair once joined) is encoded string by string inside the same
tag. A list holding a hole or anything but a string goes as before. `wireBytes.check.ts`'s reference encoder writes
tag 23 its own plain way (putStr per string) and its decoder walks each string's units; both checks echo the lists
through value.rs. Every module was rebuilt for it. dxfExportRoute (ROUTE_FIRSTS=9, solo, Node; first / warm ms,
TypeScript writer against op 151 with its flat gather): onoken r12 8.9 / 8.2 against 12.0 / 7.5, 2018 11.9 / 11.4 against
13.4 / 9.0; Ladybug 2018 r12 8.0 / 7.4 against 12.6 / 7.8, 2018 8.3 / 8.6 against 12.8 / 7.9 (before: Ladybug's
whole call 10.1 warm against the writer's 6.7). The first calls there are a fresh instance with nothing compiled; dxf's
warm-up (index.ts) does not run op 151.

**A call's fixed first-use cost (2026-12-18, opt-wire-raw).** The 0.1–0.3 ms that a module's first call pays in the
editor's warmed state, even after warmHere, is not the glue's. In Chromium (Playwright, fresh page a run, eleven a side,
worksheet op 18 at 100 rows, its run() taken apart by hand on an instance warmed by the same calls): the input's room
and copy 0.005 ms, no memory growth, the answer's decode 0.010–0.015 ms; the op 0.15–0.19 ms against 0.085–0.11 after,
and encodeValue 0.06–0.09 against 0.01. The same op on other data of the same size after the first call is as fast as
the repeat (so it is not branch history learnt from the one input). `--no-wasm-lazy-compilation --no-liftoff` leaves
most of the gap; a busy spin before the call leaves all of it; one call of the same op on another input of that size
just before takes it all away (0.110 first against 0.100), and no idle gap after the warm-up halves it. So it is the
op's and the glue's code gone cold between the warm-up and the call (caches, predictors), which the TypeScript's first
call pays too, once; the module's path pays it in the glue and in the op. Nothing in run() to cut; the worksheet
gates stay as measured.

**The fixed cost of a call (2026-12-19, opt-callcost).** Node, warm, load 9 to 18 so the numbers are rough. Parts of a
small call (the building door's input, 13 keys with two nested objects; raster's smoothstep, three numbers): the
encode, the copy in, the Rust call, the answer's read. Three changes, all in format, every module:
- wasm.ts: an object's shape and its key records persist from one encode to the next (bucketed by first key), so a
  message naming a known shape writes no JSON per object (writerOf's JSON.stringify was 9% of the door's profile) and
  no join. The door's input encode: 2.48 to 0.86 µs. Bytes identical to the previous encoder (3,000 random values in one
  process, 0 mismatches; the check was a scratch script, not committed).
- rodeo-format wasm.rs: freed blocks of 256 bytes or less are kept on 16-byte class free lists, up to 2 MB, past that
  given back to dlmalloc. dlmalloc's malloc and free were about 20% of the door's Rust profile. A chunked pool kept 130 MB
  of freed 100-byte blocks and grew a 100 MB block to 465 MB; this one grows it to 131 MB, as before. Door call in the
  loop: 3.4 to 2.8-3.0 µs, same run pair, load 9.
- value.rs and wasm.rs: a top-level number list parses straight to the operation's array (one pass, was packed then
  unpacked); the answer is written into the last answer's room when that is 1 MB or less.
What did not move: a scalar call. smoothstep (raster 905) is 0.27 to 0.30 µs before and after, of which JavaScript's
encode is about 0.06, alloc and copy 0.05, the Rust call 0.08, and the answer's read 0.05: the fixed cost is spread, no
one step dominates any more. TypeScript does smoothstep in 0.004 µs, so a scalar helper stays TypeScript-faster whatever
the glue. The door and window (about 5 µs warm against 0.3 µs TypeScript) remain the Reader's Arc keys, Value::get,
Obj::put and the writer's key tables (each a few percent of the profile); not done.
First calls: an interleaved A/B at load under 5 (1-minute load 4.7 to 5.1), 10 fresh processes per arm, median.
The old arm is the 4f3d32956 .wasm files loaded by this branch's JavaScript, so the JavaScript glue is the new one in
both arms (only the module differs): door (building 1201) 2,915 µs old, 2,894 new; placed (stage 6) 1,529 and 1,526;
smoothstep (raster 905) 1,190 and 1,020. The new modules are 0.3% to 1.1% smaller. No first call is slower, so no cut
was made.

**Initial memory (2026-12-16).** Every module starts with 8 MB (`packages/.cargo/config.toml`, `--initial-memory`), not
1.1 MB. A call reserves 4 times its input in one grow (wasm.rs's `call`), so with 1.1 MB every first call on an input
past about 250 KB grew the memory by about 7 MB (at a 1 MB input, 7.3 MB in 67 of the 68 modules). With 8 MB an input up
to about 1.7 MB needs no grow. The memory is reserved, not touched: resident memory is the same (stl, 2,000 to 1,000,000
facets: 86 / 172 / 512 MB peak, base and new alike). The config applies to vwx/rust/csg too (rebuilt with build.mjs),
and scripts/rust.ts hashes it, so a change to it stales every built.json. A grow-induced collection was not reproduced
on stl's first call or the generic 1 MB probe (the scavenges in the call are the answer's objects, on both sides).

A `Map<string, Uint8Array>` (a reader's sibling files) arrives as `Value::Map`. Read it with `.entries()`.

**The fast lane (2026-12-21, format).** A small call (a point, a box, a few parameters, a few numbers back) costs about
190 ns through the general call: the message encoded in JavaScript, room taken in the module and the bytes copied, the
Value decoded in Rust, the answer encoded and decoded again. For a sum of a few operations that is all of it (fitDistance:
11 ns in TypeScript, 197 ns routed). The fast lane carries numbers only: one buffer of f64 kept in the module
(`wasm::fast_in`), which JavaScript writes the input into through a kept Float64Array view, `rodeo_fast(op, len)` runs the
crate's `fast(op, &[f64], &mut Vec<f64>) -> bool`, and the answer's numbers are copied over the buffer's start for
JavaScript to read. No message, no Value, no allocation once the buffer is big enough; a memory that grew is noticed by
the kept view's length (a grown memory detaches its old buffer), so no `memory.buffer` getter is read per call. fitDistance:
197 ns to 31 to 36 ns a call (geom/src/fastLaneWasm.check.ts). How a crate takes it:
- lib.rs: `pub fn fast(op: u32, input: &[f64], out: &mut Vec<f64>) -> bool` dispatching on `op / 100` to each module's
  `fast(own, input, out)`, and `rodeo_format::exports!(call, fast);`. The same op numbers as `call`, and the same Rust
  function behind both, so the answers are the same to the bit. False hands the call back (the TypeScript then runs).
- TypeScript: `wasm.fastNumber(op, IN)` for one number, `wasm.fast(op, IN)` for several (a new Float64Array), NO_WASM to
  the TypeScript body; `IN` a module-level Float64Array filled per call, so nothing is made per call. Strings, flags and
  objects cross as numbers (codes, 0 and 1, counts then values).
- A big typed answer the caller copies into its own array (a picture's pixels): `wasm.call(op, input, { into: dst })` copies an answer that is one typed array of exactly `dst`'s byte length straight from module memory into `dst` and answers `dst` itself (any other answer is decoded as usual; tell them apart by `answer === dst`), so the decoder's copy is skipped. Pair it with the crate taking the destination's bytes over (`take_bytes`) rather than `to_vec()`.
- An answer of several numbers read every call: `wasm.fastInto(op, IN, OUT)` writes it into the caller's kept `OUT` and gives its length (-1 for NO_WASM), so no array is made per call (`fast` makes one, about 60 ns more).
- Every crate answers op 999999 (`wasm::FAST_ECHO`, for checks): the input back, then as many zeros as its first number.

## The check

`src/<name>Wasm.check.ts` loads `../<name>.wasm` (`await wasm.use(readFileSync(new URL("../<name>.wasm",
import.meta.url)))`) and compares `wasm.strict(op, input)` with the TypeScript function, using `differ` from
@rodeo.build/format (it says where they first differ). Compare the model, or the error message, on:

- the package's own check inputs;
- thousands of made-up files: every variant and version, every optional part, every error the reader raises, and the
  same files cut short and scrambled;
- every public sample in `~/Desktop/openvwx-scratch/version-samples/<format>/` (never committed: this repository is
  public);
- one big file, timed, with both times printed.

A trap counts as a failure.

Timing checks that time a fresh child process (fbxRecordsRoute.check.ts, ifcExportRoute.check.ts) write the child's
bundle to `os.tmpdir()`. On macOS that is `/var/folders/...`, and there a fresh module's first call ran about 1.5 ms
slower than the same bundle, with the same bytes, run from any other folder (2026-12-16: fbx's 100 × 100 raw grid
3.5 ms from there against 2.1 ms elsewhere; the fbx row passed once the check ran with TMPDIR set to a folder outside
it). The editor never loads a module from there, so run those checks with `TMPDIR` set to a scratch folder when
reading their timings.

## Building and checking

From `web/`, with rustup's toolchain (`~/.cargo/bin` first on the PATH; Homebrew's rustc has no WebAssembly target):

```
npx tsx scripts/rust.ts build <name>            builds <name>.wasm, writes rust/built.json, adds the .wasm to
                                                package.json's files and exports, lists it in src/app/formatWasmUrls.ts
npx tsx packages/<name>/src/<name>Wasm.check.ts the module against the TypeScript
npx tsx packages/<name>/src/<name>.check.ts     the package's own check, still passing
npx tsx scripts/packages.ts check               includes scripts/rust.ts check: every module built from its Rust as it is
npx tsx packages/format/src/wasm.check.ts       after any change to format/rust
```

`cargo test` is not used. Rebuild after every Rust change: `packages.ts check` fails when a `.wasm` no longer matches
its sources.

In the editor, the reader's call sites go through `withWasm` (src/app/formatWasm.ts), which fetches the module the
first time the format is read: `(await withWasm(import("@rodeo.build/off"), "off")).readOff(bytes, name)`. Change
each call site of a ported reader (`grep -rn '@rodeo.build/<name>"' web/src`).

Then note the port on the format's ledger page in `docs/formats/` (its Rodeo code and Checks rows) and run
`node web/scripts/format-ledger.ts write`.

## Left to port (logged 2026-12-20, at the deploy)

What the Rust port has not reached yet, written down when opt-wire-raw went to main and the live editor. The speed
side (ported but slower, or paying for its crossings) is the Weak points list below. Take a line out when its port lands.

**Still TypeScript in the editor (scout, 2026-12-20 evening), by hot path × size.** Under way: screen dimension layout and
measureShape (team dims), theatre scene transitions, DMX patch and magic sheet (theatrescenes), site draw/kit helpers and
the study kinds (sitekit; studykinds, 2026-12-20: daylight, moonPhases, moonPath, groundSection, sunSection, with windRose, climateChart, groundBlock and soilTriangle before them, in site modules 31 to 39; still TypeScript: tideForces (its picture is label placement over the sea outline), tideLevels, tideChart and shadowPlan (astro's grid and tide calls are most of their time, the frames small)), timelapse GIF (gif). Not started:
- **2D tool hit tests, the rest** (team hittests, 2026-12-20): split's `crossings` (scene reads; its intersections are geom's);
  select's `planBounds`, `groupPath`, `polygonSelect`, `marqueeSelect` (scene reads, run on a click or release); `scaleTo`
  (a few multiplies, not worth a call); poly's `boundaryAt` (its boundaries are geom module 3, the rest a scene read).
  reshape's picks, split's `wallCrossings` and `sideOfShape`'s core are ported.
- **3D view index building** (app/view3d.ts: fillIndex, lightTriangles, flatRuns, positionsOf, faceNormals, lineDistances):
  the lighter frame's triangle pick runs every redraw; time lightTriangles during orbit first. The rest is tied to THREE.
- **Site model redraw assembly** (done by siteattr, 2026-12-20, site module 50, ops 5001 to 5006): planParts' contours and
  bands, solidParts, stripes, figures and contourCurves' lines are lists from site.wasm (see the section at the end). Still TypeScript
  in siteModel.ts: planParts' flow arrows (flowArrows, 2,500 arrows at most) and border rings, the texture beds (drapedFaces)
  and the label work (linesAt, labelPlace, nearestOnContours in the label tools).
- **Solid-face tools' local meshes** (tools/pushPull.ts withSlab/ringSlabs/ringLines, solidEdit.ts shapeShell/applySheets/
  sheetLines, deform.ts mapFor/previewBase, analysis.ts trianglesAt/creaseLines): per drag tick, around solidOps calls.
- **2D tool hit tests** (tools/reshape.ts nearest/edgeAt/vertexAt, split.ts crossings/wallCrossings, select.ts
  polygonSelect/marqueeSelect/planBounds, poly.ts boundaryAt): O(n) screen-mapped scans per pointer move, no index.
- **Attribute-map UV maths** (geom/src/attrmap3dMath.ts has no Rust; tools/attrmap3d.ts, attrmap.ts per drag move).
- **LISP command geometry, part 2 (team lispcmds, 2026-12-20):** the pure maths is in geom module 28 (ops 2800 to 2813) and
  routed from modify.ts, draw.ts, extra.ts and core.ts. Still TypeScript: extra.ts edgesOf (reads the object's fields into
  edges; small), pathOf (the path of a polyline or arc for the trim and break), quad and newLength (small arithmetic).
- **Writers on generate/import** (app/buildingWrite.ts writeBuilding, slabRing, boxUvs; sitecontext/writer.ts): big, one-off.
- **Theatre 3D beams** (looks/beamShape.ts is pure; beams3d.ts rebuilds on each drawing change with a JSON signature).
- Smaller: machine.ts residue (holeParts, slotParts, springParts, trapezoidFlats), engineeringProperties.ts section
  properties, tools/cloud.ts cloudOutline, tools/gis.ts graticule, dividingLines.ts, tools/segments.ts, roofFace.ts,
  theatre numbering valuesAt, fitDistance and spinPath in render/animationPath.ts, cutListWindow.ts using cutListOf.

- (Render layers' unpremultiply is in raster.wasm, op 1906 (picture_pass.rs), routed from raster's `unpremultiply.ts` and used by render/passes.ts; `unpremultiplyWasm.check.ts`: 1,500 made-up pictures and the hand cases equal to the bit between the module, `unpremultiplyTs` and main's frozen copy; 716 changed; 1024 × 768 TypeScript 1.95 ms, module 0.77 ms. Not routed: `cubeOf` is one colour's scalar step and `hashColour` one string's hash, neither a loop over a picture, so a call would cost more than the arithmetic.)
- (Light coverage map's heat-map picture is in stage.wasm, op 306 (coverage_image.rs), from `coverageImage.ts`; the editor's coverageMap.ts puts the bytes on its canvas. `coverageImageWasm.check.ts`: 1,200 made-up lux grids (sizes 1 × 1 to 96 × 64, zeros, negatives, NaN, infinities, tops from zero to NaN) equal to the bit between the module, `coverageRgbaTs` and main's frozen copy (`coverageImageMain.ref.ts`), none handed over. 96 × 64 map: TypeScript 0.25 ms, module 0.06 ms.)
- (Building's SVG pictures are in building.wasm, module 34: op 3401 planSvg and op 3402 solidsSvg (picture_svg.rs), from `packages/building/src/pictureSvg.ts`; the editor's features/building/picture.ts looks each part's material up and calls them. `pictureSvgWasm.check.ts`: 1,000 plans (every shape kind, odd pens, fills, weights, NaN coordinates, empty plans) and 1,000 solids (faces of 0 to 14 corners, colours that are not hex, clear and solid, all five views, widths 1 to 1,200) equal to the byte between the module, planSvgTs/solidsSvgTs and main's frozen copy (pictureSvgMain.ref.ts); none handed over. engine.check.ts still passes.)
- (Calculators' pure maths are in geom.wasm, module 24 (calculator_maths.rs, ops 2401 to 2407): beltLength, beltCenter, beltMinCenter, chainPitchesOf, chainCenterOf (the chain's least centre distance comes in as minC; chainMinCenter stays in the editor, it reads the sprocket tables), solveTriangle (the module answers a code and a key, and calculatorMaths.ts words the message) and triangleAreaOf, from `packages/geom/src/calculatorMaths.ts`; src/app/calculators.ts keeps the names and the dialogs. `calculatorMathsWasm.check.ts`: 3,000 belt, 3,000 chain, 3,000 triangle (1,513 triangles and 1,606 messages across the five kinds) and 3,000 area cases equal to the bit between the module, the TypeScript bodies and main's frozen copy (calculatorMathsMain.ref.ts); none handed over. Site.wasm rebuilt for the geom embed.)
- **Shop cut list (shopcuts, 2026-12-20).** cutStock, nestSheets, costOf, flatParts, platformParts (with legPositions,
  joistCount and sheetPieces) are in stage.wasm (module 52, ops 5201 to 5209), and cutListOf (5204) does the whole list in
  one call. The app still asks cutStock, nestSheets and costOf one at a time: cutListWindow.ts's cost lines come from the
  cut's counts, so using cutListOf there needs a second pass over the window's refresh. Not done here.
- (Stair and curved wall are routed again, with main's geometry, 2026-12-20: building ops 2301, 2801 and 2802.)
- (Curved joins and curved doors are routed too, 2026-12-20: building ops 3101 to 3106, curved_joins.rs. Taken out of the list.)
- **Photoshop (psd, 2026-12-20):** the writers are in psd.wasm (writePsd op 1, the render layer record and merged picture ops 2 and 3; writePsd hands over the sizes it refuses and the blend modes it does not composite). Checked to the byte in `psd/src/psdWasm.check.ts`; module about 2.5 times faster on 4000 × 3000 with ten layers. The reader is in psd.wasm too (`readPsd` is op 4; `psdReadWasm.check.ts`: 80 made-up documents, 12 render layer files, the 60 public files and 4,425 damaged inputs read the same both ways, none handed over; the module is faster: 4000 × 3000 with ten layers 380 ms against 610 to 660 ms in TypeScript, the largest public sample by pixels 11 ms against 28). The drawing helpers in `shapes.ts` the editor's Photoshop look calls are in psd.wasm too (ops 5 to 10, `rust/src/draw.rs`: `outlinesBox`, `strokeOutlines`, `gradientMapPx`, `paintRgba`, `coverageOf`, `regionOf`; each TypeScript body is kept as `...Ts`). `psdShapesWasm.check.ts` compares them to the bit: 402 box, 401 outline, 602 gradient-map, 1,862 paint, 304 coverage and 252 region cases (seeded outlines, curves, NaN and infinities, 2 to 12 stops with equal positions, solid, gradient and pattern paints, alpha full, short and empty, sizes 0 × 0 to 40 × 40, the stored .5 rounding), 0 differences; a message that polygon-clipping numbers with its segment counter is compared without the number. Hand-overs by design: non-whole sizes, a gradient with no stops, and 27 clipping failures of made-up input. Possible raster issue, not changed here: raster's `byte` (blend.rs) rounds with Math.round, but a Uint8ClampedArray store rounds half to even, so a blend that lands exactly on .5 may differ between raster.wasm and its TypeScript; the PSD checks did not hit one.
- **Photoshop drawing helpers (psd, 2026-12-20):** 4000 × 3000 timings, TypeScript against module (best of three, warm): `paintRgba` with a gradient and alpha 642 ms against 637 ms; solid 83 against 93 ms; `strokeOutlines` (200 subpaths of 50 knots) 1.5 against 1.2 ms; `outlinesBox` (200 outlines of 1,000 points) 2.3 against 10 ms; `coverageOf` (a 2,000-point ring) 280 against 283 ms; `regionOf` (200 unions of 50 knots) 2,484 against 1,939 ms. Weak points: `gradientMapPx` is a few numbers, so its call copies cost more than the arithmetic (100,000 calls 0.8 ms in TypeScript, 31 ms in the module), and `outlinesBox` pays the copy of every point in; the editor calls them once per shape, so they stay on the module for parity. `coverageOf` and `paintRgba` copy their whole answer out (a Float32Array of w × h, a Uint8ClampedArray of 4 × w × h), so they gain nothing. Not routed: `histogramOf` (palettes/histogram.ts) and `channelThumb` are counting and canvas loops over a whole raster that would copy it for no gain, and `canvasRing` is four points. `composite.ts`'s `compositeLayers` runs on the raster package, not here.
- **Messages in Rust copies.** Main's text sweep shortened about 35 messages that Rust ports keep: in building, geom,
  site and stage. They were matched by hand at this merge. A message changed in TypeScript must be changed in its Rust copy
  too. A check that lists Rust message literals with no TypeScript match would catch that. One was run by hand at this merge.
- **Ported at this merge (in vwx.wasm):** main's arc radius from an arc's two ends (`partArcRadius`, geometry.rs),
  its 2023 → 2022 component step and 2022 undetermined types for a save to an older year (year_export.rs), its
  hidden-layer and R12 sheet-viewport notes in the DXF writer (dxf_write, dxf_held.rs), and the viewport `crop` outline
  in the gathered viewport info (model_gather.rs). Checked against the TypeScript like the rest.
- **Ported (roof dormers, building module 32, ops 3201 to 3203, 2026-12-20):** dormers.ts's pure logic moved to
  `dormerShapes.ts` and `rust/src/dormer.rs`: `buildDormers` (all of a roof's dormers in one call: their faces by role, plan
  lines, roof tops and the main roof cut open, or the message), `parseDormers` (the Dormers text, row by row, the messages as
  codes), `siteOf` (one row's place on the ring). The roof comes in as plain data, its build stays in roof.ts. The TypeScript
  is kept as `buildDormersTs`, `parseDormersTs` and `siteOfTs`; `dormers.ts` only re-exports. Check:
  `packages/building/src/dormersWasm.check.ts`: 252 seeded roofs (square and L outlines, gabled edges, pitches 20 to 40
  degrees), 1 to 4 dormers each, half placed to fit and half wild (off the outline, on gables, zero and huge widths, non-finite
  numbers, overlaps): 246 dormer sets, 21 of them cut roofs, the rest refused with their messages; 601 sites on the outline
  and 26 off it; 32 bad texts and 120 junk texts; 1,280 cases, equal to the bit between the module, the TypeScript body and
  the frozen main copy (`dormersMain.ref.ts`, HEAD's dormers.ts: main has no dormers.ts yet). Four dormers on a made roof:
  TypeScript 0.18 ms, module 0.14 ms (warm, best of 3 x 60).
- **Ported (branches merge, vwx.wasm ops 1462 and 1463):** `mergeDocuments` (branches/merge.ts) and `keepOnly` (units.ts),
  with writeDocument, identityPlan, renumberNames and the renumber helpers, in branch_merge.rs on compare_units' Units. The
  TypeScript is kept as `mergeDocumentsTs` and `keepOnlyTs`; `keepOnly` reads the drawing's bytes now (Units.source). Only
  `mergeUnits` (the editor's retries on split units) stays TypeScript. Check: web/src/features/branches/mergeWasm.check.ts: 13
  public samples merged three ways from seeded edits, targeted scenarios (moves apart and on the same object, a delete against a
  move, renames of one object and of two, a class both sides create, adds on both sides, a layer and an object), every conflict
  settled ours, theirs and mixed, blank drawings in mm and ftin, damaged bytes as base, ours and theirs, and keepOnly of each
  sample to three object sets: 472 merges and 39 keepOnly sets, all equal to the bit; damaged input threw the TypeScript's
  message, none handed over. Timing on the largest public sample (15.3 MB), merged with an edited copy: warm best of 3,
  TypeScript 439 to 448 ms, module 333 to 344 ms; first call in a fresh process, TypeScript 502 ms, module 353 ms. Not slower,
  so no Weak points line.
- **Ported at this merge (Compare, vwx.wasm ops 1460 and 1461):** `diffDocuments` (branches/diff.ts) and `readUnits`'s
  work in compare_units.rs, the TypeScript kept as `diffDocumentsTs`. Check: web/src/features/branches/diffWasm.check.ts:
  13 public samples diffed against themselves and against seeded edited copies both ways round, blank drawings in mm and
  ftin with edits, and damaged bytes of two samples (70 cases: all threw the TypeScript's message, none handed over).
  195 diffs equal to the bit, 92 unit summaries equal to the bit. Sample-side class edits are refused by the editing
  session on most public samples (no "None" class), so classes are covered on the blank copies. Timing, best of 3 warm,
  the largest public sample (15.3 MB) against an edited copy: TypeScript 118 to 135 ms, module 85 to 87 ms; first call in
  a fresh process: module 295 to 311 ms, TypeScript 561 to 598 ms. Not slower, so no Weak points line.
- **Ported (Make 2D hidden parts, geom module 21 op 2101 (moved from 20/2001 at the merge, where the LISP curves took module 20), 2026-12-20):** make2d.ts's `unseenParts` moved to `geom/src/unseenParts.ts`, its pass in `geom/rust/src/unseen_parts.rs`: the grid of the visible segments, each hidden segment's cover, and the emitted-piece keys, one call. The TypeScript stays as `unseenPartsTs`; main's copy is frozen in `unseenPartsMain.ref.ts`. make2d.ts imports the package; the drawing itself (the sections, the classes, the group) stays in the editor. Check: `geom/src/unseenPartsWasm.check.ts`, 817 cases (seeded lines on coarse and fine grids with shifted back rims, degenerate, tiny and huge coordinates, non-finite and zero tolerance), 0 differences against the TypeScript and main; 4 handed back. Timing, 1,500 visible segments and 1,500 hidden lines, warm, best of 3 x 5: TypeScript 2.3 ms, module 1.7 ms.
- **Ported (exterior dimensions, building module 33 op 3301, 2026-12-20):** exteriorDims.ts moved from the editor into `building/src/exteriorDims.ts` with its whole pass in `building/rust/src/exterior_dims.rs`: the snapped union of the walls (through format's polyclip, as joinWalls does), the outlines (wall_polys.rs), then every building's chains in one call. The TypeScript is kept as `exteriorChainsTs`; main's file is frozen in `exteriorDimsMain.ref.ts` (it loads under Node, so the check runs it as it stood). The app (dimensionExteriorWalls.ts) reads the package and starts building.wasm. Check: `building/src/exteriorDimsWasm.check.ts`, 513 cases (seeded boxes, L and T plans and scattered walls at three scales, options at random, degenerate and non-finite input), 0 mismatches against the TypeScript and against main; a refused join is handed back and not exercised by the checks. Timing, 192 walls in 48 boxes with openings, warm, best of 3 x 5: TypeScript 9.5 ms, module 2.4 ms.
- **Ported (site path redraw, site module 4 op 415, 2026-12-20):** sitePath.ts's `plan` and `redraw` moved to `site/src/sitePathRedraw.ts` and `rust/src/path_plan.rs`: one call per redraw returns the figures the record takes (start, end, slope, index, count), the plan's shapes and looks, and the 3D quads. The text is made in the app (a length in the drawing's units, a slope as a percentage, a transverse profile's name), so the module gives (shape, kind, value) triples to fill in. The TypeScript is kept as `sitePathRedrawTs`; main's copy is frozen in `sitePathRedrawMain.ref.ts`. Check: `site/src/sitePathRedrawWasm.check.ts`, 717 cases (seeded paths and rings, degenerate and non-finite inputs, the five non-finite ones handed back), 0 mismatches against the TypeScript and against main. Timing on a 400-corner path with 40 profile points, six transverse profiles and 3D on, warm, best of 3: TypeScript 56 ms, module 1.4 ms.
- **Fastener plug-in redraws (fasteners.ts):** every Fastener kind is one module call per redraw (machine ops 1003, 1106,
  2101 to 2103, 2200 to 2206, 2301 to 2309). Their 3D solids are still TypeScript. fasteners.ts does not load under Node
  (i18n.ts uses Vite's import.meta.glob), so its Part mapping is checked by the typecheck and in the browser only.
- **Editor features not started:** the undo diff, and the object index (that team stopped). The raster
  filters and paint tools (`src/app/raster`). The search snapshot build.
- **The whole object index in the module (a later op, not 1136):** measured and not routed, by Cal's choice (vwx.md, Open questions). Op 1136 is File X-ray (below).
- **siteModel:** its editor-level checks can't run under Node (the interface text needs the browser's i18n).
- **ConnectCAD redraw, what is not ported:** joined stays in schematic.ts (it reads the devices and sockets off the session), and
  so do the record writes and the drawing calls, which only turn the step's plain shapes into records. The redraw, its drawn
  shapes and looks (circuitDrawn, op 1517), the Corners and Path text, autoHop, endOf and describe and the fingerprint are
  ported (2026-12-20; see the ConnectCAD notes below). The cable routing pass is ported too (cableWays.ts, see the next note).
- ConnectCAD cable routing (cableWays.ts, module 17 ops 1711 to 1714, 2026-12-20): the whole pass is routed (the editor reads the drawing into plain data, circuitRouter keeps prime's state). The module sends the network and racks on every call, so it is slower: 250 cable paths, 400 circuits, ways after prime TypeScript 38.6 to 50.3 ms against module 112 to 193 ms; prime TypeScript 761 to 808 ms against module 794 to 879 ms. Likely cost: the wire copy of the network per call; a held network in the module would cut it. Checks: cableWaysWasm.check.ts (900 drawings, 8,247 ways, 54,000 betweens, 0 mismatches, handed cases checked), src/features/theatre/connectcad/cableRouting.check.ts (700 drawings against the frozen main reference, 0 mismatches). autoHop is ported since (circuitText, see below).
- **zlib trailers (checked 2026-12-20, no change):** codecs' inflate, TypeScript and Rust alike, does not check the zlib
  Adler-32 trailer or trailing bytes, and gunzip doesn't check gzip's CRC-32 or ISIZE, so the two agree. Only the engine's
  DecompressionStream rejects such streams; psd and pdf, whose TypeScript reads through it, check the trailer in their crates
  to match. Left as is on purpose: a stricter codecs would refuse damaged files that open today.
- **Raster op 1906 is taken** (render layers' unpremultiply, leftovers team, 2026-12-20): the raster package is the
  integration session's lane; this one op was added from the editor port. Use another number for new raster ops.
- **Teams queued and not run:** redraw-whole (the redraw's scene walk in one call), building-flat (building objects'
  meshes as flat arrays), raster-first (the raster tools ahead of the rest).

## Weak points (parity first, 2026-12-18)

- **Split's wall crossings (geom module 26, op 2603, 2026-12-20, team hittests):** slower on the module than in TypeScript and main: 5,000 walls 0.035 ms against 0.010 (main 0.05); 50,000 walls 0.495 against 0.095 (main 0.41). The call copies the whole wall list in each time, and the crossings are a few multiplies each. Kept for parity, not gated; a held handle for the walls is the fix.
- **LISP command maths, single calls (geom module 28, 2026-12-20, team lispcmds):** sideOf called one pair at a time, 20,000 calls,
  TypeScript 0.31 ms against module 10.4 ms. Each call copies three points in and a number out. Use the batch distsToSegments
  for loops; a loop of single sideOf calls stays slow until the caller passes its segments in one go.
- **Dimension layout (geom module 25, ops 2501 to 2511, 2026-12-20):** one call per layout, warm, best of three, 20,000 calls (TypeScript against module): dimensionLayout 2.70 against 17.00 ms; frameLayout 2.03 against 16.89; ordinateDrawing 0.89 against 16.00; radialLayout 2.45 against 17.43; diameterLayout 2.13 against 17.50; angularLayout 12.68 against 25.92; angleArc 4.15 against 20.54; arcLengthLayout 8.76 against 21.87; seriesLayouts of 8 points 1.56 against 4.85; pathLength of 10 points 3.09 against 11.09. The layouts are a few dozen multiplies, so the cost is the crossing: the input numbers copied in and the Float64Array decoded into the objects the editor keeps. The layouts stay routed for parity, slower or not, as the brief asks; the fix to try later is to keep the frame or the preview's points in the module so a pointer move crosses fewer numbers. measureShape: 10,000 rectangles one call a shape, TypeScript 5.59 ms against module 6.69; measureShapes batch 4.39 ms; 10,000 mixed arcs and polylines TypeScript 50.72 ms, module 37.10 ms, batch 33.73 ms (the module wins on arcs and the Simpson integration, the batch makes the calls cheaper). Not gated; left as they are.
- **Calculator maths (geom module 24, 2026-12-20):** one call on warm, best of three, mean of 20,000 (TypeScript against module): beltCenter 245 ns against 282 ns; chainCenter 7.9 ns against 311 ns; solveTriangle sss 94 ns against 978 ns. The dialogs call these once per click, and the copies of the arguments cost more than the arithmetic, so they stay on the module for parity.

- **Building pictures (picture_svg.rs, 2026-12-20):** 40-item plan, TypeScript 0.040 ms, module 0.045 ms (warm, best of three, mean of 20): the module is a little slower, the copies of the plan cost about what the text does; kept for parity. A 200-face solid is faster: 0.308 ms against 0.189 ms.

Cal's direction (2026-12-18): port whole features to Rust for parity first, routed with a TypeScript fallback and no
speed gate, and write down where the module is slower; optimise once a feature is all in Rust, since a fix to one
function can be wasted by how the next one uses it. A port is not reverted or gated for being slower. Each line: what,
TypeScript against the module (Node warm unless said), and the likely cost. Add to it as ports land; take a line out
when its fix lands.

**Which engine decides (2026-12-21).** The checks time in Node 22, whose V8 is older than the editor's: there a module's
call to an imported Math.pow costs about 110 ns, in Chromium 156 about 22 (hypot 48 against 14). A weak point whose time is
in js:: maths is judged in Chromium with `web/scripts/wasm-browser-bench` (headless Playwright Chromium; its run.cjs says how):
the physical sky is slower than the TypeScript in Node and 1.6 times faster in Chromium. docs/port/OFFENDERS.md has the table.

- GIF frames and files (codecs ops 1600 and 1601, 2026-12-20, codecs/rust/src/gif.rs and codecs/src/gif.ts): the timelapse, Sun Study and the embed turning picture write their GIFs through codecs now (gifenc is no longer imported by the editor). Timing 100 frames of 800 x 600 (gradients, merged to 256 colours, the file written at the end): gifenc 235 s, codecs.wasm 67 s, the same 7,795,984 bytes. gif.ts (the TypeScript body) was not timed. Likely cost: the quantizer's merge is quadratic in the number of rgb565 bins (each merge re-scans the bins' chain), so a frame with many colours costs most; the LZW and the copies of 480,000 pixels a frame are the rest. The first version held each frame's index bytes (one byte a pixel) until the file was made. It now streams: gifFrame LZW-compresses each frame and returns its finished image block (graphic control, descriptor, local table after the first frame, data), and gifFile writes the header, the blocks and the trailer, as gifenc does. Peak RSS for 225 frames at 800 x 600 (the harness gives every mode a separate process, same frames, 16,241,583 bytes out): the index-holding version 415 MB, gifenc 318 MB, the streamed version 215 MB. gifWasm.check.ts holds each block to the bytes gifenc's writeFrame appends (118 checks, all equal).
- building curved joins and curved doors (ops 3101 to 3106, 2026-12-20, rust/src/curved_joins.rs and curvedJoinsShapes.ts): the join of a curved end to a straight wall (straightJoin, op 3101) and its side join (op 3102), the whole mitre pass of the curved ends in one call (op 3103) and the whole side pass in one call (op 3104), a wall's door refresh in one call per wall (op 3105) and a door's pose at a click (op 3106). Checks: packages/building/src/curvedJoinsWasm.check.ts, 5,431 cases (1,500 straight and 1,500 side joins, 400 seeded sets of 2 to 11 curved ends, 800 walls with doors refreshed moved or not with lost doors and clicks, degenerate input), 0 mismatches, 32 non-finite cases handed to the TypeScript; src/features/building/curvedJoinsRoute.check.ts, 3,600 routed editor cases against main's maths frozen in curvedJoinsMain.ref.ts and curvedDoorsMain.ref.ts, with curvedJoins.check.ts and curvedDoors.check.ts run with the module in use, all passing. Timing, warm, best of 3: a join pass of 12 curved ends (the mitres and the side pass) TypeScript 7.1 µs, module 10.9 µs; a door refresh of a wall with two doors TypeScript 0.4 µs, module 1.6 µs. Weak points: the module is slower on a single small join or door, because each call copies its numbers in and its answer out and the arithmetic is a few hundred operations; the passes run on every wall edit, so they stay on the module for parity. The ends' joins and the drawing's reads and writes stay in the editor (curvedJoins.ts keeps the walls and undo steps). Not routed: poseAt and flippedAt (used inside the refresh and the spot only).
- building curved wall (op 2801 the whole wall, op 2802 the cuts across the ends, 2026-12-20): routed again with main's
  geometry (doors and windows, joins, the paler fills, the marks), checked to the bit against main's kind
  (curvedWallRoute.check.ts, 600 settings, 374 built) and against the TypeScript body (curvedWallWasm.check.ts, 1,499
  walls and 2,296 cut sets). Warm, typical 90 degree wall (three layers, two openings) TypeScript 0.15 ms against the module
  0.33 ms; long 340 degree wall 0.44 against 0.95. Likely cost: each call copies its numbers in and the plan's objects out
  as wire values, and the wall's plan (a few hundred items on a long wall) is built as one Value; the cuts op runs
  once per validation (readyOf on each keystroke and join pass), so it adds a crossing each time.
- clevis pin step (machine op 1106, clevisStep, 2026-12-20): one call per redraw. Node warm, one step of a metric 10 mm pin from the top: TypeScript 2.46 us against the module 4.33 us (clevisStepWasm.check.ts); the module answer is flattened and rebuilt as points per call, so the crossing costs more than the small drawing. Optimise later.
- geom render scene sloping test (module 86, op 8603, 2026-12-19): the made-up 1,000,000-triangle scene, grid 48, best of
  three warm (renderBuildWasm.check.ts): before, TypeScript 758 ms against the module 558 ms; after, TypeScript 773 ms
  against 49 ms. The module painted each triangle's grid cells one by one (several hundred a triangle there); it now
  makes four sparse-block updates a triangle, pushed down once (Lows in rust/src/render_build.rs, grids up to 64 cells a
  side; the cell loop beyond), with the three-corner min and max inlined. Native, the Rust alone went 433 to 37 ms. Left:
  about 20 ms of the module time is the crossing (the corners encoded into the call, in format's encoder), and the
  per-triangle arithmetic, which must stay in the same order to the bit.
- vwx texcoords capOf (op 112, 2026-12-19): each call crosses the whole triangle list again, and model3d's TypeScript
  build calls it per face, so a build of n triangles crosses n lists (O(n²) bytes). Routed for parity; the lever is one
  call per build (a new op over every face's cap, from Rust or a resident list), not a gate.
- vwx wall inserts (ops 140 to 144, 2026-12-19): a door placement in a 200-wall drawing, TypeScript against the module
  (fresh Node processes, median of two): first placement 42 to 45 ms TypeScript, 46 to 47 module; second 14 to 15
  against 12 to 13. Level, and the cut and fill take a whole solid across the boundary per call. wallInserts calls
  cutOpening and fillOpening once per opening per solid part, each taking the previous answer back, so an edit with
  several openings crosses the solid once per opening. The lever: one op taking a wall's openings in order (a new
  Rust op from 1450, with a module rebuild), or a resident solid handle. The flatParts path for a wall's new mesh
  (op 1420, via edit.ts meshRecords) is already routed; a flat-array form would save the nested face arrays, also a new op.
- geom hatchLines (modules 80 and 81, 2026-12-19): the redraw's hatch and tile cells run in the module, but each
  tile's motif stroke is still TypeScript. It is now cached by motif shape (motifStroke in renderer.ts, 2026-12-19): a
  hit costs 0.03 µs against 0.54 µs to build with a stub Path2D in Node (the real browser build costs more; not measured
  in a browser). The motif's own stroke stays TypeScript, so a tile with many motifs still pays one build per new shape.
- vwx units.ts (ops 1200 to 1206): formatLength in feet 0.13 against 0.80 µs, in mm 0.07 against 0.60, formatArea 0.11
  against 0.66, parseLength 0.32 against 0.81. A call this small is all crossing (encode, call, decode); it runs for
  every label and dimension drawn, so it is a first target: batch the labels of a redraw into one call, or keep the
  editor's per-label formatting in the module that already holds the drawing. Batched (ops 1440 and 1441, formatLengths
  and formatLengthValues): the rulers' labels and the data bar's fields go in one call each, 60 ticks 0.011 ms against
  0.059 per tick (feet and inches). Dimensions still format one at a time (made or changed, not per redraw).
- trim hover (geom ops 9002 to 9004, HeldTrimBoundaries in trimPlan.ts): the layer's boundary list is held in the
  module, keyed, and a move sends the hovered path, the click and the skipped object's position. 10,000-object layer,
  per move (2026-12-19, one run each): TypeScript 3.26 ms, copying (op 9001) 2.47 ms, held 0.18 ms; before this, copying
  was 4.31 ms against TypeScript 5.74 ms (the whole list rebuilt each move). The held list is dropped when the layer's
  signature changes (scene revision, hidden objects, class visibility). The held list also keeps each boundary's box and
  a grid over them, built at hold time (rust/src/trim_plan.rs, Grid): a move tests only the boundaries sharing a cell with
  the hovered box, and sorts them back into list order. A box in more than 32 cells, or not finite, is kept loose and
  tested each move. Per move, scratch timing (2026-12-20, mean of 300 short hovers and of 50 long ones, best of three),
  before to after: 10,000 objects short 52.1 to 3.7 µs, long 76.3 to 9.1 µs; 100,000 objects short 511 to 2.5 µs, long
  726 to 27.5 µs; 10,000 in one 200-unit area short 71 to 21 µs, long 98 to 48 µs. (The 0.18 ms above was another run.)
  Checks: trimPlanHeldWasm section F (1,000 grid-shaped layers, four asks each, 3,622 with a range); trimPlanWasm
  unchanged. Next: the grid build's own cost at hold time, not timed yet.
- grasshopper sameChunk (op 1): 2,000 chunks of 10 items 0.24 against 12.6 ms (53×). Each comparison crosses with two
  chunk trees; compare whole archives in one call instead.
- vwplugin controlPointsOf (op 1) 0.33 against 2.8 µs, objectShape (op 2) 2.9 against 47 µs: crossing of small inputs
  and of the ~15 KB script sources each call.
- DXF op 151 (the flat gather), plain 2D drawings in Chromium: flatten, encode and copy are 55 to 90% of the TypeScript
  writer's whole time. Next: object ids as short ordinals (36-character UUIDs are 87% of the string table, used only as
  keys; checked to give the same file), and compact rows (46 float slots an object, most empty). The held route
  (1115/1117) already wins these drawings about 2× when the module holds the drawing.
- geom nearestPiece (extract op 803, x200 on 2,000 edges, best of 3, 2026-12-19): TypeScript 22 ms, the copying op 191 ms
  (the whole edge list crosses in on every call), by key 17 ms (ops 813 to 815, HeldPieces in extractShapes.ts, one
  small call per click). The editor's Extract tool asks by key now. The extract check's own figure on its 8,000-triangle
  cylinder is 96 ms TypeScript against 183 ms copying.
- worksheet parseDelimited (op 20): wins its first call at every size, but loses warm from 150 to 600 rows (Chromium:
  300 rows 0.095 against 0.105 ms), so DELIMITED_READ_WARM_MIN_CHARS is 59,000 for now (was 3,000). Likely the cells'
  slices made in JavaScript from the offsets.

- Scalar helpers called in loops, 200,000 calls (best of 3), TypeScript against the module: max mulMat (op 4) 24.7
  against 126.7 ms and translationMat (op 5) 1.8 against 101.1; jt lzmaPropsFromByte (op 7) 0.6 against 99.4; step
  isTessellatedBody (op 56) 0.3 against 55.8; maya shortName (op 3) 6.9 against 63.9; usd usdIdent (op 4) 34 against
  73. About 0.3 to 0.5 µs of crossing a call against work of a few ns: port their callers (max's controller products,
  maya's and usd's name loops, step's body walk) so the loop runs in the module, then these become plain Rust calls.

- vwx's second wave (ops 1230 to 1290), small calls 1.5 to 25× slower than the TypeScript: space cleanRing about 1
  against 2.8 µs (14 µs on its first runs), simplify keptVertices 60 against 95 µs, pictureFit 3.4 µs, meshPlace
  flattenParts 6.7 µs. records' newGuid now calls the routed uuidString, so every new GUID crosses; batch a guidPool's
  worth in one call. dwg timestampDate (op 103), 100,000 calls 40.3 against 68.4 ms.
- dgn op 41 (dgnV8MeshRoute side 48) wins its first call by a clear margin: 3.57 against 4.33 ms (2026-12-19, two solo runs, the
  answer flat and rebuilt in TypeScript); the gate is 55,000 bytes (32 by 32 and up, 10% ahead there; 30 by 30 is a tie). Its answer's helpers are separate functions, so the first call
  compiles 45.7 KB of the module, not 57.0. The rest of the first call is format's value writer and reader and dlmalloc, which
  every module pays. (dwfPathRoute was this too:
  2026-12-19 its first call went from 2.70 to 1.8 ms, the gate from 16,000 to 8,000 characters; see the dwf row.)
- raster (the editor's image maths, @rodeo.build/raster, 2048² in Node): desaturate was 64 against 25 ms in the module
  (the per-pixel max and min went through the float helpers); now whole integers and the answer written in place: 8 to
  10 against 22 to 27 ms warm (2026-12-19, fresh Node, load about 9). Its first call still loses at 2048² without a
  warm-up (22 to 43 against 28 to 33 ms; the fresh pages of the module's copies), and the warm-up it has (warmWith) is
  not run by the editor yet. lutRgb 8.6 both. sampleRaster stays one point a call in TypeScript, so transform, imageMath and contentMove (which sample
  every pixel through it) are still TypeScript: port them as whole-image operations. Most of adjust/colour and
  adjust/tone (equalize, levels, hue/saturation, channel mixer and the rest) and the callback-driven selection tools
  (grow, similar, colour range, brushes) are not ported yet.
- raster transformRaster and turnRaster (2026-12-19, fresh Node, load about 9): were 817 to 1,111 and 454 to 614 ms at
  2048² in the module; now 631 to 775 and 390 to 440 against TypeScript's 704 to 922 and 435 to 454 (cold and warm). The
  weights per tap were worked out per pair of taps (a sample's x weights and y weights once each per point now), and the
  premultiplied channel is a table (c × a ÷ 255, the same expression), not a division per tap; the answer is written
  in place. A per-axis tap table per output column does not apply: the source point depends on both coordinates
  (rotation and skew). transformRaster at 512² is level with TypeScript warm (49 to 50 against 52 to 53). geom nearestHit (100k triangles) 4.1
  against 8.5 ms and pointInPolygon 0.019 against 0.042 ms: one call copies the whole mesh or ring in, so keep the
  mesh in the module across picks. vwx cameraDrawing 4 against 59 ms over 20,000 calls (small calls).
- Not a speed point but a known gap: vwx plainFacesOk (op 1281) reads a sparse array's holes as numbers, so it answers
  true where the TypeScript answers false. The editor passes dense faces; hand sparse arrays over if that ever changes.

- raster scalar colour helpers (ops 901 to 906: rgbToHsl, hslToRgb, rangeWeights, chromaOf, smoothstep, noiseAt)
  0.86 against 0.02 µs a call: any per-pixel caller that still calls them from TypeScript pays that for every pixel,
  so the adjustments are being moved into whole-picture ops (raster part 5). They already are: hueSaturation,
  colorBalance, blackAndWhite, photoFilter, selectiveColor, gradientMap and equalize are module ops (406-411, 414, 418),
  parity-checked, and 2026-12-19 measured (2048², warm, fresh Node, load about 9): hueSaturation 142-191 against
  1,141-1,357 ms, selectiveColor 460-700 against 3,170-4,650, blackAndWhite 412-500 against 1,420-1,950, photoFilter
  54-57 against 385-475, colorBalance 61-75 against 89-106, equalize 77-90 against 105-114, gradientMap 47-53 against
  64-74. The first call in a fresh process still loses for equalize (150-174 against 113-119), gradientMap (123-156
  against 74-82) and colorBalance (120-144 against 113-120); those are fresh pages of the module. 2026-12-19 (step 2):
  raster is in formatWarm.ts's PACKAGES (warm.ts is its warm-up: one warmWith listing every routed op) and picturesWarm.ts
  starts it with warmFormat, once per page, the first time picture work is likely (a drawing with an image in it, a picture
  selected, the Bitmap menu or a picture tool opened, the Photoshop look chosen), so the warm-up runs hot in a worker and once here. Its first calls then win at 512² for every op,
  and at 2048² for gradientOf, transform and turn; equalize, gradientMap and colorBalance still lose (RUST-COVERAGE.md
  has the numbers). raster at 2048² polygonMask (200 points)
  33.6 against 32.0 ms, brushDab 13.4 against 11.9, sampled colorRange 141 against 116, the lasso's gradientOf 128
  against 106: copies in and out dominate. 2026-12-19 (fresh Node, load about 9, 2048², module now against TypeScript):
  polygonMask warm 26 to 28 against 32 to 37 ms, first call 67 to 81 against 40 to 45 (polygon's coverage was one f64 per
  pixel of the picture, 32 MB fresh on each call; now one row, and the answer written in place); colorRange warm 65 to 68
  against 61 to 86, first 103 to 124 against 84 to 98; gradientOf warm 129 to 170 against 155 to 195, first 172 to 196
  against 149 to 182; brushDab 2048² warm 59 to 63 against 53 to 70, first 63 to 72 against 56 to 72 (it copies the 4 MB
  mask in and out per dab, now held: see the step 3 note below). The first calls still lose (fresh pages in the module). The
  per-pixel Math.hypot is now format's js::hypot (V8's algorithm in Rust) in raster's colorRange and gradientOf, not the
  engine's: 2026-12-19, 2048² warm, gradientOf 33 to 38 ms against 149 to 185 TypeScript (was 129 to 170 against
  155 to 195), colorRange 57 to 81 against 62 to 84. Bit-equal to Node's Math.hypot over 20,000,000 pairs and triples
  (hypotWasm.check.ts --full; 200,000 by default). Safari's Math.hypot can differ in its last bit from V8's; the module
  now follows V8, so a Safari run of colorRange or gradientOf may differ from its TypeScript in that bit.
  2026-12-19, step 3 (brushDab): the brush stroke's mask is held in the module between its dabs (BrushStroke in
  select/ops.ts; ops 813 to 816 in mask.rs; a dab sends its centre, radius and value, and the tool reads the mask back
  once per flush). 2048², per dab: 0.02 ms held, against 0.07 TypeScript and 0.73 for the per-dab module call (op 807,
  which copied the whole mask each dab); first dab 0.23 to 0.28 against 0.40 to 0.48 TypeScript; a 200-dab stroke with
  its read-back 7.4 to 7.8 ms against 14.4 to 15.2. The stroke's construction (one copy into the module) is not in these
  numbers. Dropped by end() (the pointer's up), and when the stroke is collected without it (a FinalizationRegistry);
  with no module, or one that stops answering, the stroke replays on a TypeScript copy (brushStrokeWasm.check.ts: 171
  checks, the module gone mid-stroke included).
  2026-12-19, step 4 (first calls): what lost the first call was the compiled code, not the copies. A big loop's first
  call runs the baseline code (V8 optimises in the background, and a running call does not switch over), so the warm-up
  must run long enough for the optimised code to exist: 20 ms (the default) left equalize's first call at 175 ms
  against 91 after 1.5 s of warm-up (its warm median 84). formatWarm.ts's HOT_MS gives raster 2 s in the worker
  (off the page's thread). 2026-12-19, step 5 (lazy): the warm-up no longer starts on every editor load. In real Chromium
  (Playwright, dev server, the lazy warm-up finished at 2.0 to 2.1 s, first call at 2048²): desaturate 14 ms against
  TypeScript's 23.8, equalize 75 against 83, gradientMap 43 against 42 (level). HOT_MS stays at 2 s. With that, at 2048² every first call wins or ties against TypeScript (colorBalance 61-64
  against 80, gradientMap 38-40 against 52-53, gradientOf 34-38 against 145-155, equalize 83-95 against 83-97 level).
  The three whole-picture ops also write their answers straight into the answer (colour.rs: map_rgb_into,
  remap_luma_into, gradient_map_into, equalize_into, colour_balance_into): one picture copy fewer each; that did not
  show in the first call (the tier-up did) but it is one less 16 MB copy a call.
- vwx part 8 small calls, per call: countOf 1.10 against 0.30 µs, cloudToMeshFile (40 points) 12.2 against 1.9,
  sheetEntriesFilled 0.45 against 0.04, moduleReadsNodes 0.40 against 0.01, growBoxFaces 2.5 against 1.7; whole
  calls: flatParts (20 parts) 1.56 against 0.88 ms, sourceDataProblems (400 polygons) 2.21 against 1.57 ms;
  fileWords copies the whole file in to read a few bytes (0.90 against 0.34 µs on 4 KB).
- astro per-instant calls: sunPosition 0.86 against 0.09 µs, rev 0.25 against 0.007; the scans (a year of
  phaseEvents or sunPassage, a month of tideTurns) are level. The studies' kinds loop over instants: a batch op over
  an array of instants would fix them.
- geom stitched now turns its triangles outward in the same call (191 against 402 ms at 100k triangles); outward and
  withoutSpareCorners clone their lists each pass and search with contains, which is most of solidEdges' module time;
  the face maths (tangentFaces, shellCopies, taperedFace) re-weld the mesh on every call and look planes up linearly.
  geom's outward duplicates vwx csg's, and geom's solidEdges is the TypeScript's algorithm, not wall_cut3d.rs's
  (fixed 0.01 weld, split_t, join_straight): merge each pair once parity is done.
- Route-check timing gates that failed under load (other builds running), to rerun alone: vwxWarmRoute nodeAt,
  first call after an edit 4.93 against 4.86 ms and 2.26 against 1.40; vwxMarionetteRoute networks, cold first call
  15.1 against 8.5 ms. Every value matched.

- Small calls that copy a face, ring or mesh in each time (geom part 7 and 8): insideRing (1,000 points) 0.050
  against 0.008 ms, rimSideAt 0.60 against 0.067, offsetRim 0.58 against 0.15, nearestEdge (2,000 edges) 0.79
  against 0.40, surfaceBend (100k triangles) 18.1 against 7.6. A handle that keeps the mesh in the module between
  calls would fix the lot.
- site terrain chain (op 2801, rust/src/terrain_chain.rs, 2026-12-20): terrainOf's whole chain in one call, the source
  points and border in, the existing and proposed surfaces out (crop, sculpt, swale and vertex edits, pads, aligned,
  paths, limits, lines, contours, spoils and beds, each step as siteModelShapes.ts's terrainChainTs, which is the
  fallback). One Ground (heightLookup's grid) per surface. Check terrainChainWasm.check.ts: 1,109 seeded made-up
  cases (every modifier kind, overlapping, holes, collinear and duplicate points, NaN heights, tiny and huge
  coordinates, empty rings, a 1e12-long outline, a zero-width swale), 992 answered by the module and equal, 117 handed
  to the TypeScript (a NaN source height or sample), 4 thrown by both with the same message. Timing, a made-up site
  of 50,000 points and 20 modifiers, best of three: chain TypeScript 528 ms, module 271 ms. Bounds: every outline
  loop past CHAIN_LIMIT (2,000,000 points) throws in both bodies (along, lineHeights, swale and sculpt extras).
  Not done: point queries. terrainOf is memoised per model in the editor (siteModel.ts, keyed by the model's three
  field strings), so surfaceHeightAt reads a cached grid in TypeScript; a crossing per query would cost more than the
  lookup, so no held path yet. Not measured: the retaining wall (200 sections) and the editor-level memo check, since
  siteModel.ts loads i18n.ts, which needs a browser; the memo's drop-on-edit is by construction (the key is the strings).
- site: decodeTerrarium (256² tile) 0.47 against 0.24 ms; earcut (2,040 corners with a hole) 93 against 65; gridRange
  0.17 against 0.09; heightsAt and triangleFigures rebuild their grids on every call. gridHeightAt is ported but not
  routed: 2,000 single lookups cost 52.8 against 0.25 ms because each copies the grid; it needs the grid kept in the
  module. Ground's drape, groundFaces, areaFaces and stripFaces, limitsAround and sectionProfile stay in TypeScript
  because they call a height callback per point. earcut.rs is copied from format into site (and agent, geom may
  follow): fixes land in every copy.
- building: wall framer small calls (frameWall 86.6 against 36.9 µs for a 50 m wall with 30 openings, wallInfo 19.0
  against 7.4, countPieces 27.7 against 21.2); roof face cleanRing 43.1 against 8.4, splitHoles 637 against 549.
- astro: fillTriangle called singly (2,000 on 400²) 53 against 15 ms: nothing in TypeScript loops over it now. The
  batches over instants (a year of sunSky at 10 minutes 29.3 against 25.1 ms, a month of tideHeight 5.6 against 5.0)
  are level: the output objects are built on both sides.
- vwx part 9: legacyRead on a 3.4 MB 2018 body 13.3 against 3.6 ms; nearOrigin (200k points) 32.4 against 2.0 ms:
  flattening the points to cross dominates.

- geom part 10 to 12: solids3d prism 70.6 against 113.7 ms, placedSolid 8.4 against 13.4, onLayer 9.0 against 14.1,
  loft 0.70 against 1.05 (each call flattens the profile in and rebuilds the solid out: a solid kept in the module would
  cut both); autoHybrid keyhole (400 corners, 20 holes) 1.02 against 4.86 ms. surfaceAt and itemMapper stay in
  TypeScript: they take one point per call and would need the base surface kept in the module.
- agent: the plan reader's pieces routed one by one were slower (mergeCollinear 0.66 against 3.29 ms, findLadders 0.42
  against 3.25, sweepBands 4.8 against 8.4); readPlan whole in one call (op 22) is level, 7.1 against 7.0 ms on 2,001
  lines, so the pieces cost only when called alone. build's element ops (604 to 613) return events the TypeScript
  replays, which costs more than the geometry on small elements: walls 140 to 172 against 285 to 347 µs, standalone
  window or door 22 to 29 against 57 to 66, fence 205 against 276 to 309, steps 7 to 16 against 20 to 33. hintOf
  (10,000 names) 0.94 against 4.47 ms. extentOf (2,000 segments) 0.04 against 0.81 ms.
- stage: placed (op 6) was 34.4 against 0.85 µs at 200 points with an object per point; it crosses as one flat
  Float64Array since e4a5514cd: 3.6 µs, and 0.91 against 0.03 µs at 4 points (the fixed cost of a call: the ~25 shape
  builders calling it want porting whole). unitCourses (op 7) flat since bbc6eeb74: 373 to 60 against 24 µs. luxOn was
  1,025 against 7.3 ms for 2,000 points because the Rust dropped photometry.ts's peakCandela cache (a 2,001-step
  integral per instrument per call); cached by the inputs' bits since bbc6eeb74: 9.3 ms, and planWash 7.9 to 1.7
  against 1.5. layerTop (300,000 triangles) 0.47 against 2.37 ms: nums() copies each list in. lensHeight, poolRing,
  steelOutline and boltSide are a few µs of crossing around sub-µs sums.
  Lesson for the remaining ports: keep every cache the TypeScript keeps, and cross point lists flat.
- site landmark (module 6), fixed 2026-12-19: faces now answer as one Float64Array of coordinates and a Uint32Array of
  face lengths, rebuilt in TypeScript in one loop (the old Array.from per face was 0.9 of prismFaces' 1.0 ms). Warm,
  module against TypeScript: prismFaces (2,000 corners) 0.132 against 0.238 ms (was 1.115 against 0.229); canopyFaces
  0.032 against 0.046 (was 0.074 against 0.036). absAreas, the schedule's path (2026-12-19): each outline's ring has its flat
  x, y pairs made once, with the ring (landmarkRead outlineOf, kept by the shape's points). absAreasFlat holds each flat
  ring in site.wasm under a key (kept on the flat; the copy is made once, by op 609 from a room, and a FinalizationRegistry
  drops the key when the flat is collected). A warm read (op 610) sends the keys (4 bytes a ring) and Rust sums the held
  rings. A module that does not hold a key answers -1 and every ring is held again in the same call (a renew, or a first
  read). Warm, module against TypeScript (objects): 300 rings of 40 corners 0.026 against 0.042 ms (0.61x; the copy-in
  path it replaced was 0.060); 10 rings 0.0037 against 0.0011 ms, still a loss. Per call at 10 rings (breakdown run): the
  module call with its keys in and its sums out 3.2 to 4.9 µs, of which the sums are under 1 µs; the rest is the call's
  fixed cost, which the copy-in path paid too; TypeScript sums the 10 rings in 1.6 to 1.8 µs. The fixed cost is the format
  team's. First call after warm-up: 0.35 to 0.63 ms against 0.9 to 18 ms TypeScript at 300 rings; without warm-up 3.0 to
  3.8 ms against 2.4 to 3.1 ms (both cold). Parity: landmarkShapesWasm.check.ts held section (a warm call, a forced renew,
  outlines collected under --expose-gc). The warm-up (warmWith and warmHere) covers ops 601 to 607 and absAreasFlat.
  A 4-corner prismFaces call is 2.3 against 0.8 µs: the fixed cost of a call. agent roof with a
  dormer 120 against 91 µs. search fuzzyMatchEach (2026-12-19): the query prepared once per call, the text's fold shared by
  the two equality tiers, the separators a match, the lower-case count without units; warm 10,000 names 13.7 to 15.4
  against 26 to 31 ms (0.49 to 0.53x; was 20.6 against 18 to 22.7), 10 names 0.52x, 1,000 0.69x. First call after
  warmHere (2.4 ms, idle): 0.31 against 0.85 ms at 10 names, 3.5 against 10.5 at 1,000, 26 against 43 at 10,000.
  runQuery (18,000 objects): a snapshot per scope (query.ts snapshotOf) holds the objects, the env and each field's
  numbers (Float64Array, numberColumn) and texts (each distinct string once, then codes, textColumn). It is keyed on
  doc.revision() (vwx's counter, 1f6d092a9: up on every edit, undo, redo, rebuild, symbol or annotation open and close),
  read after the objects, so a snapshot never holds an older revision than its contents. The check
  (queryWasm.check.ts, snapshot section) renames an object and changes its class through the edit API: the next query sees
  both, agrees with runQueryTs, and a query with no edit in between reuses the snapshot. Measured before the revision
  (array identity keyed): a repeat query, warm: module 2.3 to 5.1 ms against runQueryTs 16.6 to 30 ms; the same code with no
  module 2.05 ms, so the module's per-call copy of each numeric column (about 0.9 ms) makes it slower than its own
  TypeScript on repeats. First call on a fresh document: module 30 to 70 ms, runQueryTs 23 to 34 ms.
  The whole where clause runs in the module (ops 102 to 108). Each snapshot holds its numeric columns (102), text codes per
  field (105), blobs (106: the kind test, the visibility, record tests, text tables over the distinct strings) and compiled
  programs (107) under its key, dropped with it (104, and through a FinalizationRegistry). A repeat sends only the program
  id (108), and the module answers every object's verdict as bytes; TypeScript walks the answer for the kind count and the
  cap. -1 means a piece was lost (a renewed module): the pieces are held again and the run asked once more. With no module
  in use, the per-object TypeScript path runs instead. Parity: 2,426 cases in queryWasm.check against runQueryTs (every
  operator and field kind, NaN, empty strings, missing fields).
  Measured at 18,000 objects (real drawing, three layers, interleaved, median of 25): repeat warm, module 0.37 ms against
  the TypeScript snapshot path 0.65 ms (runQueryTs 14 to 16 ms); first query after a rename, module 10.31 ms against 10.95 ms
  (runQueryTs 15.8 ms). The first-query margin is narrow: most of that time is the snapshot build (env memos, numeric and
  text columns), which both paths share. Open: the snapshot build (per-object Map memos in makeEnv, textValues for kind
  with records).
- machine: small parts pay the fixed crossing cost (about 2 µs a call) on drawings of tens of points: rivet 2.20
  against 0.39 µs, clevis pin 2.49 against 0.23, wing nut 3.63 against 1.06, parallel key 2.07 against 0.38, spur gear
  side 3.23 against 1.61, sprocket side 3.86 against 1.88, linear chain 12.95 against 8.05, spoke openings 11.79 against
  6.75, lock nut front 10.75 against 8.22, bellevilleSide 2.73 against 0.36, a simple spring 3.03 against 1.94 µs. The
  Rivets are now one call (fastener team G, op 1003, rivetShapes.ts `rivetStep`): a rivet's family, size, length,
  heads, view, beyond and placement in, its placed outlines, lines and circles out, the heads and the check built in
  Rust. The redraw in fasteners.ts then makes its Parts from that answer, not one call per outline, line or circle.
  Retaining rings and washers are one call (fastener team G, op 2201, ringShapes.ts `retainingRingStep`): the ring's
  arguments, placement and angle in, its placed outlines, lines and circles out, or the ringProblem code (1 to 5) for a
  refusal, from rust/src/fastener_step.rs module 22 and ring_shapes.rs's `ring_of` and `ring_problem_code`. Timed per
  redraw with the module in use (ringStepOld.check.ts), DIN shaft front: old 25.95 µs, one call 23.19, TypeScript step
  30.93. Per call (ringStepWasm.check.ts): TypeScript 26.29 µs, module 19.19.
  Wing nuts are one call too (fastener team G, op 2200, wingShapes.ts `wingStep`, rust/src/fastener_step.rs module 22):
  the nut's Wing, view, beyond, placement and hidden dashes in, its placed outlines, lines, circles and hidden lines
  out, with the dashes cut in Rust (dashPiecesTs's steps) or the dashed line style kept. Timed per redraw with the module
  in use (wingStepOld.check.ts): DIN solid front 11.70 µs on the old module path against 9.25 in one call (TypeScript
  9.22); stamped front 7.64 against 5.64 (TypeScript 9.42); solid top 4.41 against 4.84 (TypeScript 1.74). Per call alone
  (wingStepWasm.check.ts), solid front with dashes TypeScript 3.13 µs, module 5.89. The one call trades the crossings
  for the module's own dashing, so it is no faster than the TypeScript for the small nut's top view.
  Hex cap nut (DIN) is one call too (machine op 2101, nutShapes.ts `hexCapNutStep`): its crown, body and
  placement in Rust. Timed per redraw with the module in use (hexCapNutStepOld.check.ts), M10 front with centre lines: the
  old module path 8.98 µs, one call 6.64 µs, TypeScript step 7.62 µs. The call beats the old path, not the TypeScript yet
  (the crown and hex are the bulk of the work, so the crossing is a smaller share).
  Acorn nut (Inch) is one call too (machine op 2102, `acornNutStep`, both crown styles): its crown from rivet_shapes' acorn.
  Timed (acornNutStepOld.check.ts), 5/16 in low crown front: old module path 11.51 µs, one call 7.56 µs, TypeScript 9.16 µs.
  Knurled thumb nut (DIN and Inch) is one call too (machine op 2103, `knurledNutStep`, the detail and centre lines included).
  Timed (knurledNutStepOld.check.ts), DIN 466 M2.5 front with detail: old module path 7.85 µs, one call 6.04 µs, TypeScript 3.50 µs,
  so the TypeScript is the fastest of the three here; the call still saves the crossings.
  Eye bolt is one call too (machine op 2301, boltShapes.ts `eyeBoltStep`; module 23, bolt_shapes.rs `call_step`): the eye's
  drawing and its placement in Rust. Its hidden lines stay in the drawing's own frame and are dashed and placed in
  TypeScript (one geom call, the placement no longer one call a piece). Timed (eyeBoltStepOld.check.ts), ASME 1/2-13 shoulder
  eye, side with centre lines: old module path 20.95 µs, one call 17.29 µs, TypeScript 24.18 µs (one run, not best of three).
  Swing bolt is one call too (machine op 2302, boltShapes.ts `swingBoltStep`; checks swingBoltStepWasm.check.ts, 1,902 steps,
  0 differences, and swingBoltStepOld.check.ts, 4,152 bolts, 0 differences). Timed (swingBoltStepOld.check.ts), 1/2-13 UNC
  side with centre lines: old module path 23.08 µs, one call 20.53 µs, TypeScript 25.95 µs (one run).
  Swing eye bolt is one call too (machine op 2303, boltShapes.ts `swingEyeBoltStep`; checks swingEyeBoltStepWasm.check.ts, 2,145
  steps, 0 differences, and swingEyeBoltStepOld.check.ts, 4,552 bolts, 0 differences). Timed (swingEyeBoltStepOld.check.ts), M12 x 1.75
  DIN 444 eye, side with centre lines: old module path 21.97 µs, one call 18.14 µs, TypeScript 28.06 µs (one run).
  T-bolt, U-bolt and J-bolt are one call each too (machine ops 2304, 2305, 2306; boltShapes.ts `tBoltStep`, `uBoltStep`,
  `jBoltStep`). Checks, each with a Wasm and an Old check: tBoltStepWasm.check.ts 2,316 steps, 0 differences, and
  tBoltStepOld.check.ts 4,850 bolts, 0 differences; uBoltStepWasm.check.ts 2,350 steps, 0 differences, and
  uBoltStepOld.check.ts 4,808 bolts, 0 differences; jBoltStepWasm.check.ts 954 steps, 0 differences, and jBoltStepOld.check.ts
  2,552 bolts, 0 differences. Timed (one run each, old module path / one call / TypeScript): T-bolt 1/2-13 UNC front with
  centre lines 22.17 / 18.71 / 25.13 µs; U-bolt 1/2-13 UNC side 22.11 / 19.32 / 25.79 µs; J-bolt 1/2-13 UNC side with a hex nut
  57.07 / 54.06 / 173.16 µs. The J-bolt's TypeScript is the slow one (its nut and washer stack); the module is the faster here.
  Thumb screw is one call too (machine op 2307, boltShapes.ts `thumbScrewStep`, fasteners.ts ThumbScrewTool.shapes): all four types,
  every size, five points, the front, side and top views. Checks: thumbScrewStepWasm.check.ts, 3,744 steps, 0 differences (4 handed
  to the TypeScript), and thumbScrewStepOld.check.ts, 5,858 screws, 0 differences. Timed (one run), #6-32 type A regular, side with
  centre lines: old module path 5.30 µs, one call 5.01 µs, TypeScript 7.26 µs.
  Bolt-and-nut plates (a screw with its washers and nut, op 2309, combinationStep, fasteners.ts BoltAndNutTool.shapes) are one call
  too: screwShapesWasm check stacks included, screwStepWasm.check.ts 1,500 more combinations, 0 differences; screwStepOld.check.ts 1,500
  more, 0 differences. Timed (one run), 1/4-20 UNC bolt with a washer and a hex nut, side with centre lines: old module path 24.60 µs, one call 24.29 µs, TypeScript 44.50 µs.
  Carriage, lag, wood and sheet metal screws are one call too (machine op 2308, screwShapes.ts `screwStep`, fasteners.ts
  CarriageBoltTool, LagScrewTool, WoodScrewTool and SheetMetalScrewTool shapes; the step is the same for all four, only the
  screw each builds differs, and each is typechecked, not run under Node). The carriage bolt's screw is the one timed: the screw's
  drawing (combinationTs, no stacks) placed in the call, its hidden lines dashed in TypeScript. Checks: screwStepWasm.check.ts,
  3,848 steps, 0 differences (4 handed to the TypeScript, 34 the TypeScript refuses and the module hands over), and
  screwStepOld.check.ts, 5,642 redraws, 0 differences. Timed (one run), 1/4-20 UNC carriage head, side with centre lines: old module
  path 7.64 µs, one call 7.23 µs, TypeScript 10.67 µs.
  Timed per redraw with the module in use (rivetStepOld.check.ts): large 19.05 mm button 4.27 µs on the old module
  path against 2.85 µs in one call (TypeScript 1.77); small 4.76 mm countersunk 2.08 against 1.45 (TypeScript 0.28);
  DIN 6 mm round 4.04 against 2.73 (TypeScript 1.83). The module call still costs more than the TypeScript for these
  small parts; the gain is the crossings saved. The hidden (dashed) lines are not in a rivet's drawing, so none cross.
  Dowel, parallel, taper and cotter pins are one call each (fastener team G, ops 2202 to 2205, pinShapes.ts `dowelStep`, `parallelStep`,
  `taperStep`, `cotterStep`, rust/src/fastener_step.rs module 22): the pin's arguments, placement and angle in, its check and
  placed drawing out (a refusal's code and value, the words stay TypeScript's). Timed per redraw with the module in use
  (StepOld.check.ts): 3/8 in machine dowel side 3.54 µs on the old module path against 3.45 in one call (TypeScript 2.48);
  6 mm form A parallel side 4.18 against 3.82 (TypeScript 2.40); 1/4 in inch taper side 14.57 against 4.44 (TypeScript
  4.38); 1/4 in square cut cotter front 4.43 against 4.03 (TypeScript 5.19). Per call alone (StepWasm.check.ts): dowel
  TypeScript 1.87 µs, module 3.58; parallel 2.27 against 3.72; taper 4.26 against 4.39; cotter 4.83 against 4.12. The step
  is no faster than the TypeScript for these small drawings: the crossing costs about what the drawing does.
  The tubular rivet (DIN 7340) is one call too (fastener team G, op 2206, rivetShapes.ts `tubularStep`, rust/src/fastener_step.rs
  module 22): the set's arguments, placement, angle and dashing in, its check, placed drawing and hidden dashes out. Timed
  per redraw with the module in use (tubularStepOld.check.ts), DIN 7340 side: old 4.00 µs on the module path, one call 3.61,
  TypeScript step 2.06; per call alone (tubularStepWasm.check.ts): TypeScript 2.33 µs, module 3.75. Like the pins, the
  crossing costs about what the drawing does, so it is no faster than the TypeScript here.
- Bugs fixed in both bodies (d12b07a4b, each now a check case): a bearing lock nut with its washer on and a slot
  under 0.5 mm grew its tab count until memory ran out (tabs now at most 360); a thread pitch of zero or less, or over
  2,000 turns, made a shaft's detailed and schematic displays loop for ever (refused with a message); a spring of zero
  wire never finished its both and section views (empty outline); pathWalk's spotsAlong with a spacing of zero or less
  looped for ever (one spot). Still open in both bodies, kept out of the checks: ConnectCAD transferredSockets with a
  NaN slot and nextPorts with an infinite count looped for ever: refused in both since ca13861ee.
- geom fillet (powerPack) 97 against 39 ms: ported whole, not yet looked at.
- stage ConnectCAD small calls (TypeScript then module, µs): hopped 2.0 / 2.8, straightPieces 0.22 / 1.37, hopArc 1.16 /
  1.56, network 5.0 / 9.2, shortestRoute 1.29 / 4.15, cablingMarks 6.95 / 9.95, loopArc 1.39 / 1.86, rowSlots 0.30 /
  1.58, busSteps 5.6 / 6.8, nextPorts 1.97 / 5.88, nextConnectorPorts 0.62 / 3.22. Each is once per object or per
  edit; the schematic's circuit redraw that calls them is ported whole now (circuitRedraw, op 1508; see the next
  bullet). along and pathLength run TypeScript at their callers (once per cable label) since d00626845.
- ConnectCAD circuit redraw, whole (circuitRedraw.ts, stage.wasm op 1508, rust/src/circuit_redraw.rs; 2026-12-20): a
  circuit's run between its ends (route, with manhattan), hops, breakout dots, number, cable mid, warnings and arrow stubs,
  in one call per circuit. Its answer is many small objects, decoded in TypeScript, so the module does not win on the
  whole step: typical circuit (4 points, 2 hops) TypeScript 4.9 µs with stage.wasm off against module 5.9 µs; 3,000
  circuits redrawn in turn, TypeScript 14.3 ms (stage.wasm off) against module 22.9 ms (its routed helpers in the module
  as well: TypeScript 21.8 ms). Likely cost: encoding the input as numbers and building an object per point on the way
  back; flat arrays out and a decode only of what the editor reads would cut it. Checks: circuitRedrawWasm.check.ts (2,500
  seeded circuits of devices, sockets, crossings, hops, buses and bad input, 0 mismatches to the bit; 2 handed, a 45 degree
  tie and non-finite inputs, with the same throw), and src/features/theatre/connectcad/circuitRedraw.check.ts (3,938
  circuits against main's own geometry frozen as circuitRedrawMain.ref.ts, 0 mismatches). schematic.ts's drawCircuit
  calls the step; its shape assembly is op 1517 (ConnectCAD drawn shapes, below).
- ConnectCAD circuit text and automatic hopover (circuitText.ts, stage.wasm ops 1509 to 1513, rust/src/circuit_text.rs; 2026-12-20):
  pointsText, cornersText, pointsOf, cornersOf (the corners, nodes and hops read at once) and autoHopChanges, which works out
  the Corners texts that a circuit's hopover changes (the editor writes them and draws them again). Timings: reading 400
  Corners texts TypeScript 1.12 ms against module 1.57 ms (main's code 1.41 ms); one circuit's autoHop on a 400-circuit
  layer TypeScript 3.15 ms, module 2.01 ms (main's code 2.31 ms, it calls the module's crossings). The module pays for the
  text it parses and builds on every call, and the editor reads each circuit's Corners again on every redraw; a flat
  reading kept by the caller would cut it. Checks: circuitTextWasm.check.ts (5,931 seeded inputs, 0 mismatches to the bit,
  92 handed: texts with unpaired surrogates, hop radii that are arrays or objects, non-finite runs), and
  src/features/theatre/connectcad/circuitText.check.ts (1,500 seeded texts and 600 layers of crossing circuits against
  main's code frozen as circuitTextMain.ref.ts, 1,437 changed texts, 0 mismatches; both ways of hopover on a layer, one
  circuit at a time and hopAllCircuits in turn).
- ConnectCAD circuit ends and fingerprint (circuitJoins.ts, stage.wasm ops 1514 to 1516, rust/src/circuit_joins.rs;
  2026-12-20): endOf as socketEnd, describe as endText, and circuitDrawn's fingerprint (the FNV-1a hash of the JSON of the
  circuit's drawn facts, as building's fingerprint). Timings: one socket end, main 0.08 µs, module 1.28 µs, TypeScript
  0.12 µs; one circuit's fingerprint (4 points, 2 hops), main 5.81 µs, module 10.08 µs, TypeScript 5.84 µs. The module is
  slower on both: endOf runs for every joined socket, so a call's wire cost is most of it, and the editor should keep the
  TypeScript for single ends. Checks: circuitJoinsWasm.check.ts (2,500 socket ends on every side, 1,500 end names, 1,500
  fingerprints, 5,500 inputs, 0 mismatches to the bit, none handed), and src/features/theatre/connectcad/circuitJoins.check.ts
  (2,000 ends, 598 of them with an adapter's host, 2,000 names and 1,500 circuits against circuitJoinsMain.ref.ts, 0
  mismatches).
- ConnectCAD drawn shapes (circuitDrawn.ts, stage.wasm op 1517, rust/src/circuit_redraw.rs drawn_op; 2026-12-20): drawCircuit's
  shape assembly, whole. The step runs the redraw (the same Rust as op 1508, in the module, without a second call) and
  gives the shapes (lines, polygons, the hopped polyline, texts) and their looks in drawing order, plus the path, corners and
  nodes for the texts. Its colours are hex, and the editor's ink and drawing attributes are applied in schematic.ts's
  drawnShapes. The signal's ink is passed in (signalInk is computed by the editor). Timings, quiet machine: typical circuit
  TypeScript 8.43 µs with stage.wasm on (its helpers in the module) and 6.12 µs with it off, against module 10.16 µs; 3,000
  circuits, TypeScript 21.9 ms (module helpers on) and 15.6 ms (off), against module 34.4 ms. The module is slower: the answer
  is an object per shape and per point, converted to JavaScript on the way back. Likely cost: the object build and the
  conversion; flat arrays out and a decode in the editor would cut it. Checks: circuitDrawnWasm.check.ts (2,000 seeded
  circuits of devices, sockets, crossings, hops, buses, dots, numbers, cables and warnings, with made-up texts, inks and
  heights, 1,817 through the module, 0 mismatches to the bit; 187 handed (unpaired surrogates, a non-finite height or
  input, a non-ASCII ink) and the 45 degree tie that throws alike), and src/features/theatre/connectcad/circuitDrawn.check.ts
  (3,938 circuits against main's drawn batch frozen as circuitDrawnMain.ref.ts, its shapes, looks, path, corners and nodes,
  0 mismatches).
- building sheetBorder 44.6 against 2.2 µs and gridLine 4.9 against 0.2 µs: the answer comes back as many small objects;
  flat arrays out would cut most of it.
- Per-item crossings undone (a routed scalar called once per object; each op stays for its check): renderer drawsPen
  and fillPatternBits, a full repaint of 41,000 objects 91.3 to 12 ms (1eb68cbab); the pdf, svg and dxf writers' same
  calls, 20,000 calls 21.1 to 0.07 ms and 5.1 to 0.03; vwx byClassGroups 10.2 to 1.5 ms and byClassGroup 7.4 to 0.6;
  dxf modernName 5,000 names 950 to 1.6 ms (it also copied the taken set per name); maya shortName per node. mixByBits
  stays routed (its TypeScript is slower). Still routed per item, listed in the audit: usd usdIdent, ifc stepString
  and ifcGuidWith, dxf insertOf/insertOf3d/designPoint/encodedPrefix, step
  isTessellatedBody, max mulMat/translationMat, archicad run keys, the editor's hit tests, agent plan.ts, pdf
  paperScale, rhino fontNameOf.
- svg writer batch (opt-svg-batch, 2026-12-19): a drawing under the 7-object gate's TypeScript walk (svgFromGather)
  with the module in use no longer crosses once per path: each pathData and visiblePathData is a placeholder, and one
  call (svg op 44, rust/src/path_text.rs) gives every path's text; null is decided in TypeScript, as pathDataTs does. A
  10,000-shape export, three runs best: walk with the batch 61.3 ms (one call, 9,999 paths), the TypeScript alone 25.6
  ms, whole in op 40 59.4 ms (not gated, noted). Checks: svgPathBatchWasm.check.ts (1,500
  seeds of path operations 41 to 43 and the batch, strict; 1,000 made-up drawings module on against off). Left in
  TypeScript: dashPattern (per item at its call site, as before, option b), the walk's text, and the export's flat wire
  (op 40, 10,000 shapes measured above). Import (read.ts): parseSvg is already one whole-file call (op 0), so nothing
  per element crosses.
- svg op 40 split (opt-svg-speed, 2026-12-19; made-up 10,000 shapes; Node, warm, best of 9; a fresh process after other
  load, so the TypeScript side read 42 to 47 ms here, not 26): gather 1.0 to 1.4 ms (gatherSvg); flatGather 2.6 to 2.9
  ms (flatLayer: per-object checks and rows); the call on that flat gather 12.4 to 13.0 ms (encode about 0.5 ms, the
  crossing in and out about 0.4 to 0.8 ms, so the Rust writer in vwx's rust/src/svg_write.rs is about 9 to 10 ms);
  op 40 with flatGather in about 15.7 ms. The
  writer is outside this package (vwx crate): not changed here. Routed export (exportSvgParts) 17.8 ms against
  exportSvgPartsTs 44.4 ms in the same run; a cold first export 33 ms against TypeScript 57 ms. The 59.4 ms and 25.6
  ms above did not reproduce. Tried and dropped (no measurable gain): preallocated flat points, Object.keys in isPt.
- svg op 40 writer rewritten (svg40-op40, 2026-12-19, merged 31e5902ea): svg_write.rs writes into one String with
  push_* functions (no string per object); full-circle arcs' fill rings are sampled only when a hatch needs them; the
  flat wire carries clips (FL_CLIP, row slot 38) and text fonts (TXF_FONT), so the public 1,242-object sample's 440
  clipped texts no longer go whole in `rest`. Native release: 10,000 shapes 11.8 to 6.3 ms, the 1,242 sample 2.2 to
  0.73 ms. svgExportRoute solo (ROUTE_FIRSTS=9, load 7): the 1,242 sample's op 40 first 2.14 against the TypeScript's
  5.81 ms, warm 1.81 against 5.78 (3.18 times; it was level, 5.17 against 5.16, before). Made-up 1,000 to 100,000
  shapes 3.0 to 4.0 times faster warm. Left: push_num_text is the largest single cost, then memmove/free/malloc from
  per-object allocations (the clip-id keys, entry construction in flat_entries); flatGather (TypeScript, about 0.26
  µs an object) is now a large share of op 40's whole time; 2 to 5 objects still lose warm (0.55 to 0.82 times,
  microseconds), so MODULE_SVG_MIN_ENTRIES stays 7.
- Shape builders ported whole from the editor (2026-12-19), slower on small objects (TypeScript / module, µs): the
  fixed cost of a call plus rebuilding the answer's objects in TypeScript outweighs the work. building door 0.8 / 7.3,
  window 1.4 / 8.3, adjacency matrix 0.6 / 8.4 and stack 1.6 / 11.5, MEP indicators 0.5–1.1 / 3.2–4.1, framing member
  0.3 / 3.1, focus point 0.7 / 1.7, linear member 2.4 / 5.5, distributor 0.3 / 2.7, bubble grid 0.5 / 2.1, speaker 2.4
  / 6.0, speaker array (7) 3.7 / 9.6, elevator 2.0 / 5.0, escalator 1.6 / 5.7, ramp 1.9 / 4.6, stair 5.1 / 9.1; stage
  junction 0.21 / 1.27, tower 0.14 / 1.09, ladders 0.19–0.55 / 0.86–1.94, base plate 0.16 / 0.78, weld symbol 5.1 /
  7.4, LED screen 0.85 / 4.7, dimension tape 5.3 / 8.2, twoFer 2.2 / 3.1, focus targets 1.8 / 3.0, photometer grid 0.24
  / 1.50, seats 16.0 / 21.1, masking 4.3 / 10.5, nearestOnPath 0.16 / 1.53 (per pointer event); site vegetation cloud
  9.7 / 17.0, irrigation pipe 1.0 / 3.5, note outlines 0.8–1.2 / 1.8–2.1, parking row 0.5 / 1.3, column plan 0.3 / 1.3,
  desk 0.6 / 1.4. The answers return arrays of small objects: flat arrays out, and the redraw step that calls them
  ported with them, are the levers.
- Stair, building op 2301 (2026-12-20, the whole of main's geometry: turning-stair handrails, U flights, glass,
  bars, spindles, cut and concrete structures, plan). Check: packages/building/src/stairWasm.check.ts, 1,500 seeded
  stairs (every configuration, structure and infill, both handrails on turning stairs, a landing set), 0 differences,
  and src/features/building/kinds/stair.check.ts, which builds the kind through the module and through its TypeScript
  on 240 seeded settings each against the frozen main reference (kinds/stairReference.ts), 0 differences. Timing,
  TypeScript / module, best of 3 x 300 in Node: typical straight stair 0.195 / 0.335 ms; U landing with glass
  0.142 / 0.239 ms. Weak points: the module answer is rebuilt into objects in TypeScript (parts, plan, rails,
  flights, newels), so a small stair is slower on the module. The spindle gap is not bounded in the maths: with
  spindles, the count is ceil(length / gap), so a gap that is not a finite number above zero is refused by both
  bodies (TypeScript throws, the module hands over), and the kind refuses a gap under 20 mm (the Spindle Gap
  problem). With Glass no gap is counted. A gap of 0.5 is built by both bodies, the same to the bit, as thousands
  of spindles.
- `js::` maths calls back into the engine (each `Math.sin`, `Math.hypot` with two arguments via `js::hypot2`) to stay
  bit-identical; trig-heavy builders (vegetation cloud) pay a call per value. A pure-Rust version would differ from
  some engines' last bit.
- ConnectCAD cable lengths (op 3301) are primed for every circuit in one call (cableRouting.ts prime), but prime walks
  each circuit's ends to collect them (stopping at the racks by a thrown sentinel), and way() walks them again, so
  circuits not in racks find their joins to the network twice. Ten cables 125 against 112 µs.
- Bounds added in both bodies while porting (each a check case): parking runs over 2,000 spaces and areas over
  2,000,000 candidate tests, aisle stripes over 200,000 lines, a NaN stall count; resampleOutline over 4,000 steps;
  compartment sinks over 20 bowls; straight stairs over 5,000 treads; general notes over 1,000 blank rows; soft goods
  over 100,000 drapes; stucco over 1,000,000 bumps; deck turns past the dot limit; flex duct pitch at most 0 (no
  hoops); photometer spacing 0 (no readings); infinite counts in seats, coverage, masking and rake (no rows);
  transferredSockets with a non-finite slot; nextPorts with an infinite count.
- `js::` maths is the common weak point of the trig-heavy ports (2026-12-19): each Math.sin, cos, atan2 or pow in Rust
  goes back to the engine to stay bit-identical, so a loop of trig is a loop of host calls. Sun Chart sweep (180
  columns) about a million host calls, 24.2 against 17.0 ms TypeScript; Sun Path curves 0.246 against 0.176 ms; soil
  boundaries 5.6 against 3.3 µs; moon path level (3.87 against 3.82 ms). The lever: maths in Rust that gives V8's
  results to the bit (V8's sin, cos, tan, exp, log, atan2 and pow come from fdlibm ports), checked across seeded
  inputs, so these loops stop leaving the module.
- Per-item helpers moved back to TypeScript at their call sites (option b; ops and checks kept), 20,000 calls,
  routed against TypeScript: hit testing pointInPolygon 11.3 / 0.27 ms, segmentTouchesBBox 10.4 / 0.72, bboxOfPoints
  11.9 / 0.27, distToPolyline 13.3 / 2.8, ellipsePoints 28.9 / 11.5; agent plan pairs 10.5–30.5 / 0.11–0.67; svg
  dashPattern 13.2 / 0.97; dxf insertOf 10.4 / 0.80, encodedPrefix (fitText) 42.1 / 9.0; pdf paperScale 8.8 / 0.26;
  usd usdIdent 14.0 / 11.6; step isTessellatedBody 28.6 / 0.83; max mulMat 14.9 / 4.7, translationMat 11.0 / 0.24;
  rhino fontNameOf 15.2 / 0.20; archicad run keys 28.7–44.6 / 3.1–3.2. Left routed (TypeScript no faster): svg
  pathData, dxf insertOf3d, ifc ifcGuidWith (11.6 routed against 36.3). The agent plan's pair loop as one call is
  the next lever there.
- Small calls slower through the module (TypeScript / module): rack drawing (42 U) 17.3 / 21.9 µs, frame 0.35 /
  1.71, free slot 0.47 / 1.06; venue parts 2.8 / 5.9; rake (12 rows) 0.95 / 4.6; wall polygon 0.77 / 1.96; align
  plane fitting 0.2–0.4 / 1.4–1.8; massing levels 0.02 / 0.85; tower members 1.9 / 4.9; lectern faces 2.8 / 8.2;
  ground section 12.8 / 17.9; deform (10,000 triangles) 21.3 / 18.8 ms is level, copying in and out.

Faster already, for the record: geom sectionView (every viewport redraw), 100k triangles 603 against 143 ms;
offsetPolyline, 10k points 1.63 against 0.18 ms; distToPolyline 0.28 against 0.12 ms. raster at 2048² selective colour
2,435 against 409 ms, hue/saturation 1,230 against 346, black and white 1,186 against 398, photo filter 271 against 36,
gradient map 189 against 38, colour balance 202 against 74, equalize 215 against 96; raster at 2048² gaussianBlur σ3 957 against 317 ms, feather 6 691 against 177,
inpaint (200² hole) 567 against 226, convolve3x3 400 against 213, expand 4 290 against 204, resample to 1024 bicubic
107 against 56; dwg r2007HeaderMeeting, 2,000 calls 216 against 71 ms; dwg dwgCrc16 (op 100), 1 MB 26.5 against 2.8 ms; emf nonzeroRegion (op 4), 400
figures 15.4 against 13.7 ms; vox modelOf (op 2), 200,000 rectangles 12.0 against 4.2 ms; ifc ifcGuidWith (op 101),
200,000 calls 291 against 94 ms; mcad catiaDescriptors (op 4), 200 calls on 20 KB 11.6 against 7.1 ms. geom at 100k
triangles solidEdges 13,471 against 3,183 ms, tangentFaces 9,818 against 3,041, shellCopies 9,883 against 3,140,
taperedFace 9,804 against 3,238, outward 212 against 55, stitched 432 against 157 (before outward joined it), loftFaces
17.8 against 10.3; capTriangles (1,000-point star) 18.2 against 1.6; edgeCuts (fillet, 12 edges) 39.2 against 9.5;
loftRings 1.61 against 0.74. raster at 2048² quickDab 109 against 37, solidFill multiply 359 against 70, objectMask
762 against 452, boxBlur 215 against 108, anti-aliased ellipse 99 against 67, trimRect 64 against 41. vwx facesOf
(2,000 triangles) 3.49 against 1.34 ms. geom at 100k triangles faceOutline 27.3 against 7.8 s,
solidFace 8.5 against 2.9 s, healed 12.5 against 8.7 s, curveCrossings 2,296 against 473 ms, closest 270 against 217;
oneRailRings and birailRings (1,000-point rails) 97 and 84 against 10 and 9 ms. site contours at 1 m 695 against 127
ms, pathGrid 73.6 against 2.1, networkOf (3,000) 699 against 158, criticalGrades 27.2 against 2.0, clipPolygonWithHoles
(2,000 points) 99 against 55. building buildRoofFace (200 points with a hole) 588 against 128 µs. astro shadow study
(100² cells, 20 solids, 12 times) 1.31 against 0.88 ms, grid trace (400²) 2.29 against 0.85. agent closureOf (100k
triangles) 2,943 against 912 ms. vwx picture raster (512×384, turned) 65 against 11 ms. geom solids3d lathe 15.3 against 7.2 ms; meshSolid solidOf
(100,352 triangles) 95.9 against 33.4 ms; chainSolids (200 corners) 12.4 against 3.9; surfaceArray arrayLayout 295.6
against 3.1, baseSurface (7,200 triangles) 37.6 against 24.9, cellLines 30.2 against 14.3; extract joined (5,400
pieces) 6.1 against 1.5; autoHybrid hybridPlan (7,200 triangles) 41.9 against 17.5. agent unprojectIso (1,728 lines)
121.8 against 45.5 ms; a part's mesh (19,200 triangles) 8.75 against 5.26; colour matching (2,000 against 256) 1.42
against 0.78; trees and shrubs 66 and 21 against 47 and 16 µs. stage stageLayout (12 m) 387 against 234 µs; a round
270° deck with braced legs 0.95 against 0.57 ms. extract pieces (8,000 triangles) 10,455 against 2,092 ms; powerPack surfaceFromCurves 48
against 1.4 ms, drape faces 1.5 against 0.5, unfolded plate 193.5 against 33.9, surface extension 4.5 against 1.6,
rebuilt curve (2,000 to 400 points) 43.6 against 20.6, rebuilt surface 124 against 49.9, thickened surface (7,200
triangles) 26.4 against 16.3; appShapes bridgeEdges (20,000 points) 14.1 against 1.5 ms. vwx legacyRead (50 MB body)
117 against 64.5 ms. machine shaft (keyed, detailed M16, centre drill) 38.5 against 19.8 µs, sprocket front 55.4
against 22.5, retaining ring 19.4 against 14.7, bevel side 16.5 against 10.1; a 10-coil spring drawn both ways 6.60
against 4.28 ms, an extension spring 2.36 against 1.39; worm front 71.1 against 26.8 µs, worm gear front 34.3 against
27.7. site fence (30 m) 0.136 against 0.111 ms, curb 0.029 against 0.012, hedgerow 0.127 against 0.053, parking area (156
spaces) 0.167 against 0.048, seating 0.064 against 0.016. building joist framing 52.4 against 18.6 µs, flex duct path
10.8 against 2.4. stage curved truss 42.8 against 22.9 µs, feature control frame 23.2 against 4.4, hole note 20.4
against 7.1, curtain 53.6 against 35.1, coverage grid 3.87 against 2.04 ms, beam loads 21.5 against 7.4 µs. raster
(1024×768) trace outlines 9.3 against 5.0 ms, centrelines 31.1 against 17.4, perspective warp 51.7 against 9.4, content move with fill 291 against 120,
shiftRaster 4.9 against 0.9, quick-mask tint 6.5 against 2.1, figure 2.0 against 0.95. site shadow hours grid
(640²) 2.07 against 0.63 ms, daylight year 0.33 against 0.28. geom project ends 300 against 68 µs, columns 120
against 42. qr encode (68 bytes) 1.48 against 0.24 ms. stage truss members 10.0 against 6.4 µs, lectern height 14.4
against 2.2.

- Editing picks (2026-12-19), all routed and bit-identical, all paying the same cost: the drawing's arrays crossed
  on every call; the module now holds them instead (2026-12-19; keyed per index build, dropped on rebuild, with a
  FinalizationRegistry for thrown-away scenes). 2D bounds index (module 50, ops 5004 to 5007), 100k objects, by key /
  copying / TypeScript: cull 0.75 / 1.49 / 0.80 ms, click 1.26 / 2.49 / 1.35 (the click reads whole-number flags
  without the full ToInt32). Box select's bounds stage still copies (0.89 TypeScript against 1.09; its entries change
  per scope). Snap grids held in the module (ops 1401 to 1409, snapHeld.ts and snapheld.rs, 2026-12-20): the module
  makes a layer's points and edges from the flat shapes and keeps them in BoxGrid's cell layout, updated edit by edit
  as BoxGrid.update does, so there is no copy, no hold, and no wait for 96 asks; the TypeScript keeps item ids only,
  and objects are built only in the TypeScript mode. 10k made-up objects, the machine loaded (three runs, ranges):
  build 29 to 32 ms TypeScript against 17 to 22 module; first query after a build 2.3 to 6 ms TypeScript against 0.6
  module (the skip set goes over with it); a query after a 40-object edit 2.2 ms against 0.66 to 0.71; 1,000 cursor
  queries (points and edge answer) 1.5 to 1.7 s against 0.37 to 0.41 s. The copying figures above (437 us, 144, 122,
  and the 2.1 ms hold) were another harness and are not comparable. Parity: 28,800 Snapper answers over 60 scripted
  scenes, module against TypeScript, 0 differ (run from a temporary script, not kept). The rest of the query is its own
  maths (the near-pair crossings are the suspect; profile edge_snap_of first).
  Snap grid build (geom module 60, ops 6000 snapsOf and 6001 gridLayout), a made-up 10k-object layer, best of 7: the
  routed snapsOf was 5.66 ms against 1.73 TypeScript before (2026-12-19: packing the arguments took 0.85, the crossing
  and Rust 2.78, the decode into PointCand and edge objects 2.04). Straight edges no longer carry eleven zero numbers
  each in the answer (about 2.6 MB less to cross), the arguments pack without a per-shape array, and the answer's
  points go straight into their arrays: now 4.08 ms (packing 0.23, crossing and Rust 1.82, decode 1.74) against 1.82
  TypeScript. It still loses, and it will: TypeScript builds the same objects, so the decode is the floor. What would
  flip it is not materialising the objects at build time (the grid keeps indices into typed arrays, objects made per
  query candidate), which changes snap.ts's layer caches too. gridLayout 0.60 module against 0.56 TypeScript, not
  changed. Check: snapGridWasm.check.ts (5,929 checks, the answer now has 9 parts). 3D
  picks (module 40, ops 4004 to 4010), 1M triangles in 1,000 groups: selection 0.53 TypeScript, 1.09 copying, 0.51 by
  key; object triangles 0.20 to 0.23 / 0.05 / 0.04 (2026-12-19: the matrices are held in the module (4009) and 4010 lists
  the sets holding the object, so a call compares and sends only those; by key was 0.09 before, when it repacked every
  group's matrix each call).
  Mesh import's corner placing (op 3002), 1M corners: 4.27 against 8.18 ms,
  and facesAt still rebuilds number[][] for addMeshes (the flat MeshPart.faces decision).
- Wins of the same round, for reference: texture colorize (raster op 2004, 1024x768) 207 against 25.6 ms, alpha mask
  4.39 against 0.87, Render Bitmap unmixed 21.9 against 10.9, render export pack faces (1M corners) 87.6 against 41.7;
  rhino export prisms (300 pieces, op 72) 5.88 against 1.53, projected UVs 0.72 against 0.42; the SVG export routed
  whole (10k shapes) 44.4 against 17.8 ms (the 59.4/25.6 ms above did not reproduce); vwx mesh parts' boxes (op 1430,
  2,000 parts) 4.92 against 0.67.

**File X-ray (vwx xray.rs, op 1136, 2026-12-20).** analyse.ts's whole report (the record categories, items, bytes and file-size shares, far objects, copies, empty layers, unused symbols and resources, big images) runs in one call on the held drawing, through Model.heldXray; analyse.ts keeps its own body as the fallback and the phases are told as before. Each category's items come back sorted by bytes; the label ties go to localeCompare in analyse.ts, because ICU's collation is not ported (Ladybug's labels hold non-ASCII text, so the module sorting ties itself would hand over most real drawings). A top-level object id that repeats or equals a layer id hands over (the object index keeps the last one), as does a number that would print in exponent form. Check: src/features/xray/xrayWasm.check.ts, 228 drawings (every public sample both with the file's bytes and with its size, blank drawings in mm and feet and inches, made-up drawings, 182 seeded edits), all answered by the module, 0 differences, key order compared raw. Timing, warm, best of five: Ladybug 2018 (147,423 records) TypeScript 32.2 ms, module 29.0; 200,000 made-up objects 459.2 ms against 453.8. Weak point: the module is level with the TypeScript, not faster: the time is the record walk (a key String and a label per item, a geometry key string per top-level object) and the TypeScript's localeCompare pass, and the answer is small, so nothing crosses that costs much. Not optimised yet.

- **SVG picture fills and mesh plan lines (picfills, 2026-12-20).** The module writes them (svg.wasm op 40, vwx.wasm op 1114; the PDF writer's held export op 1113). Timing was measured only on 400 plain rectangles (no picture fill, no mesh): TypeScript writer 1.7 ms, module op 40 with the TypeScript gather 0.6 ms, held op 1114 0.4 ms (best of 5, warm). The picture and mesh paths have no timing yet. Weak point: a picture fill is looked up among every record of the drawing (as model.ts's `recs.find` does), so a drawing with many records pays that walk once per drawing, cached in the held Doc.

## Warm-up reach (opt-warm-reach, 2026-12-17)

A warmed module's first call pays only for the code its warm-up did not reach. Measured in fresh Node processes
(`warmreach/probe.mjs`: the file's first call after `wasm.warmHere()`, against the same file's call once its code has
run, the "self" floor; the difference is the unreached compile, plus memory growth on big files):

- dxf, AC1003/entities.dxf (6.5 KB ASCII): first 0.58 ms, floor 0.53. The warm-up already reaches the ASCII entity path.
- dxf, a 4.6 KB binary DXF (made from the same public file): first 0.86 ms, floor 0.41. Reached now: the warm-up reads a
  binary of its own drawing too (`binaryDxf` in dxf/src/warm.ts, operation 150), first 0.45, floor 0.40.
- dwg, AC1015 sample_2000 (22 KB): first 1.0, floor 0.8 (old warm-up); Arc and Line (174 KB): first 3.2 and 3.4 against
  1.7 and 1.8. A made-up AutoCAD 2000 drawing of a block, hatch, spline, MText, dimension and more (3.5 KB, the writer's
  output) did not close the Arc and Line gap, so it was not kept: the remaining cost is not in the entity kinds the DWG
  writer can make. Our made-up drawings cannot reach the other versions' section code (the writer makes AC1015 only).
- A warm-up's own cost in Node: about 16 to 19 ms for dwg and dxf (idle time, the editor's warm-up).

### DXF warm-up widened (opt-dxf-reach2, 2026-12-17)

dxf/src/warm.ts's drawing now reaches what the public samples use and the first version left uncompiled: MText and TEXT
control codes (\P \H \W \Q \T \A \C \c \L \O \K \S \U+ \M+, %%c %%d %%p, groups, a group 3 continuation), a line type
(DASHED), XDATA, OCS (extrusion) on lines, circles, arcs, points, texts and lightweight polylines, lineweights, 3D and
polyface-mesh polylines and a 2D polyline with bulges and widths, an invisible-edge 3DFACE, hatches with line, arc,
ellipse and spline edges, a predefined-pattern hatch, an aligned dimension, an underlay, a 3DSOLID, a block with ByBlock
colour and line type and a block text, and a second drawing in the R12 (AC1009) layout (`WARM_DXF_R12`). Both drawings and
the binary form read in the module and give read.ts's drawing (formatWarm.check.ts asserts it). The warm-up costs
about 12 to 18 ms in Node (was 11 to 16 ms).

Paired measurement (fresh Node processes; each of nine rounds times read.ts's first call, then for the base warm-up and
the widened one, the file's first call after `warmHere()` and after running the file once on that instance, the "self"
floor; medians). The gap is warmed first minus self, in ms:

- dwfunderlay (AC1032/dwfunderlay.dxf): base 0.59, after the first widening 0.24. Cadcraft codepage file: 0.19 to 0.06.
  johab R12 (codepage-johab/ezdxf_R12_johab_mif.dxf): 0.25 to 0.18. Kiosk (298 KB): 4.4 to 3.5.
- AC1009/entities-2d.dxf: 0.25 base, 0.23 widened twice; LWPOLYLINE-OCS: 0.39 base, 0.27 widened twice; text-fancy:
  0.44 base, 0.39 widened twice. These three are the files the check named, and the gap is not closed.
- Not reach: the first call's extra time is inside `wasm.call` (format's answer and the module), not in the JavaScript
  around it (0.04 ms on the first call, 0.01 on the second, split with a wrapped `call`). Memory is not the cause: the
  instance's linear memory stays at 8 MB through the first call (no growth; `memFirst` = `memWarm`), and touching every
  page once before the first call does not change its time (0.76 to 0.92 against 0.68 to 1.04 ms). V8 eager wasm
  compilation (`--no-wasm-lazy-compilation`) and `--trace-wasm-lazy-compilation` show no lazy compile on the first call.
- Bisecting entities (warm-up on the file's header and tables plus one of its entities, then the file's first call):
  no single entity of AC1009 or LWPOLYLINE-OCS closes the gap; header and tables alone do not either. For text-fancy the
  first INSERT alone closed it at one point, but edits of its layer name, its coordinates and its ByBlock colour did not
  separate the variants within the noise (about 0.1 ms). What is left is spread over several entity paths' first
  execution; the next step is a profile of the module's first call on AC1009 with the unstripped build (RUST.md's
  recipe), not more warm-up content.
- Kiosk (planesurface/kiosk-feeder-cup.dxf, R2013+): its solids are ACDSDATA binary (ASM data); the made-up 3DSOLID's
  SAT text does not run that parser, so the 3 to 4 ms first-call gap there is probably the solid path's first run. Not
  addressed.

The check (`dxfReadRoute.check.ts`, ROUTE_FIRSTS=9, unchanged): five solo runs on this state, four pass and one fails on
AC1006/Minimal_DXF_AC1006.dxf (warmed first 0.221 against 0.104 ms; the best of nine first calls on a renewed instance
was 0.106 to 0.121 ms in the other runs, so the fail is a load spike, the machine at load 9 to 12). The earlier fails were
on tiny files too (3DFACE, AC1006 minimal, made-up 10 lines), where the module's first call on a renewed instance costs
0.06 to 0.1 ms more than its steady call and read.ts's first call is 0.03 to 0.1 ms. Not gated off: the check's tolerance
stays 0.05 ms.

### DXF first call: the shape compiles (opt-dxf-first, 2026-12-17)

Profiled the warmed module's first call on AC1009/entities-2d (unstripped build, `CARGO_PROFILE_RELEASE_STRIP=none`, V8
CPU profile in-process around the one call) against the same file's call after it ran once. The Rust is not the main gap.
The difference is format's `factoryOf` (format/src/wasm.ts): a decode compiles a constructor with `new Function` for each
answer shape, on the shape's first object (COMPILE_AFTER = 1), keyed by the shape's key list. Counted with a wrapped
`Function` during the timed call: AC1009 compiles 2 shapes (about 0.25 ms of self-time, the whole first-call gap); the
self call compiles none. Other first-run Rust differences in the profile (the OBJECTS section's groups and handles, the
BLOCK_RECORD names a multileader reads) are now warmed.

Changes (dxf/src/warm.ts, index.ts): an ENTITIES ATTDEF with its prompt and default (AC1009's attribute shape); an OBJECTS
section (a root ACAD_GROUP dictionary and a group); a BLOCK_RECORD with its handle; a second polyline with a lineweight by
layer; and WARM_DXF_SMALL, a made-up R2000 drawing with one APPID record carrying XDATA and a SHAPE (its only skipped kind).
Coverage (compiles during the first call that the warm-up did not make): AC1009 0 left (was 2); LWPOLYLINE-OCS 2 left
(was 2); text-fancy 3 left (was 6); kiosk 12 left (was 15).

Paired timing (fresh Node processes, nine rounds, load about 10, medians in ms; gap = warmed first minus the same file's
self floor). Before (ae81fada9): AC1009 0.161, LWPOLYLINE-OCS 0.267, text-fancy 0.580, kiosk 3.55. After: 0.051, 0.078,
0.307, 3.34. Warm-up in Node 18.4 to 20.7 ms (idle time).

Left, and not dxf's to fix: (1) the shapes {type, layer, shape, style, handle} (a placed entity with a handle), {} and
{kind, points, closed} (LWPOLYLINE-OCS and text-fancy): the warm-up's handled entities do not compile that shape, though
the files' do; not yet explained. (2) kiosk's dictionary shapes, whose keys are the file's own names ({ACAD_NAV_VCDISPLAY:
...}, {AcAecLayerStandard, AcCmTransparency: ...}): one compile per distinct name list, which no warm-up can cover. This is
format's call: COMPILE_AFTER = 1 compiles a shape that may never repeat, and a map keyed by names is the case. Not edited.

Renewed instance (made-up 5000 lines, nine fresh processes, medians in ms): a warmed instance's first routed call 18.2; the
same compiled module renewed (`wasm.use(MODULE)`, no warm-up on it, as the route check's modFirst) 19.7; renewed with its
linear memory written once beforehand (untimed) 17.9. So the renewed penalty (about 1.5 ms here) is the fresh memory's first
touch, not Liftoff (renewal starts from the same WebAssembly.Module, so its code is shared) and not dxf's statics (the ACI
table and the others take microseconds to build). The fix belongs to format's renew path: start() should touch the new
instance's memory before it is swapped in. Not edited (format).

dxfReadRoute solo at ROUTE_FIRSTS=9, five runs on this state: 2 pass, 3 fail. The failures are tiny files, each over the
0.05 ms level by 0.01 to 0.06 ms (gdal/polyline_smooth 0.159 against 0.102; AC1032/dgnunderlay 0.252 against 0.194;
ellipse_z_extrusion_minus_1 0.148 against 0.088; lwpolyline_smooth 0.126 against 0.054), at load about 10. Not loosened.
- ifc space-boundary areas (2026-12-19, ifc ops 22 and 24, ifcBoundaries.ts LoopAreas): one call per loop was 172.9 ms for
  3,000 surfaces of 100-piece loops against 13.0 ms TypeScript (Node, warm); batched per file (a collecting pass, one exact batch,
  one loop batch, then the reading pass) it is 30.8 ms, still 2.4 times the TypeScript. The flattening and the Value conversion
  are the rest. Same answers (equal to the bit, ifcLoopAreas.check.ts: 3,280 surfaces in 1,200 made-up files). The single-loop
  wrappers (ops 2 and 5) stay for callers with one loop. The runLength batch (op 23) for the extrusion profile lengths came
  after this; see the ifc curve batches below.
- ifc refId, numberOf, applyFrame (2026-12-19, ifc op 7, 8, 9): per attribute or per point, so a crossing per call would cost more than the work. Left in TypeScript at every call site in read.ts and ifcCurves.ts; the fix is one gathered call per file (a whole curve list or all of an entity kind's frames), not yet built.
- ifc predefinedSlotOf, shapeTypeOf, composeFrames, arcThrough (2026-12-19, ifc ops 10, 12, 13, 14): small work per call (a table
  lookup, a frame product, one arc), so they stay TypeScript at every call site in write.ts and ifcCurves.ts; the module ops exist and
  are checked (ifcWasm.check.ts). Fix: gather the file's uses into one call, not yet built.
- ifc curve batches (2026-12-19, ifc ops 23, 25, 27; ifcBoundaries.ts runLengths and LoopAreas.runLengthOf, ifcCurves.ts applyFrames and
  arcThroughs, read.ts's alignment polyShape): op 23 runLengths (one call per file: the extrusion profile lengths are recorded in the
  collecting pass and measured in LoopAreas.measure); op 25 applyFrames (one call per curve: a circle's or an ellipse's points through
  its frame, flat x, y, z numbers in and out); op 27 arcThroughs (one call per indexed poly curve: all its arcs). Same answers, to the
  bit: ifcCurveBatchWasm.check.ts (1,200 seeded sets per op, and 300 made-up STEP models read by curveReader with the module off and on,
  every curve, piece and frame equal), ifcCurveBatchReader.check.ts (200 made-up files read whole by parseIfc, module off and on, equal),
  ifcLoopAreas.check.ts (extrusions added: 3,334 surfaces, equal). Timing, 5,000 curve-bounded objects (a third ellipse planes, a third
  indexed poly curves with arcs, a third extrusions of an indexed profile), the curve stage (surfaceArea over every surface with
  LoopAreas: collect, measure, read), best of 3 in Node: base TypeScript 187.4 ms, module 206.2 ms; now TypeScript 173.7 to 178.4 ms,
  module 213.9 to 234.7 ms. The module is slower here: each call crosses the wire (a circle is a call of about 100 points, an indexed
  curve a call of its arcs), so this stage stays on the module only for parity, not for speed. Weak points: the reader is lazy, so the
  curve batches are per curve, not one call per file (the brief's two-pass curveReader is not built; a file gather needs the frames of
  every placement and the points of every curve asked for in one walk); the frame chain (composeFrames, each placement composed on its
  parent's result) stays TypeScript because each product waits on the one before; refId and numberOf (per attribute) and the predefined
  lookups (ops 13 and 14, per entity) stay TypeScript as before. TypeScript's arcThrough with NaN points sets a property at index -1 on
  the array it returns (no points, no value): the module returns the same empty list, and the check compares the points only.

## Editor maths in geom: surface booleans (module 15)

geom's surfaceBooleans.ts holds the editor's Add, Clip and Intersect Surface maths (polygon-clipping 0.15.7 plus joinHoles), routed as one call per command through geom's module 15 (surface_booleans.rs, ops 1500 union, 1501 intersection, 1502 difference, mode 0 raw MultiPolygon, mode 1 shapes with holes joined). The Rust uses format's polyclip. Check: packages/geom/src/surfaceBooleansWasm.check.ts, 1,553 cases (seeded outlines of overlap, touching, nesting, holes, collinear edges, repeats, tiny and huge coordinates, refused inputs), 0 mismatches, errors matched by message. Timing: union of 200 rings x 50 points, TypeScript 664.8 to 684.0 ms, module 280.4 to 283.6 ms (best of 3, warm); difference of 2 rings, 0.147 to 0.156 ms against 0.055 to 0.057. Weak points: the module copies every outline in, so a small boolean (a Clip Surface of two rectangles) is a few microseconds on the module against the TypeScript's; joinHoles is routed in its own export too (geom module 72, joinHoles.ts, joinHolesWasm.check.ts), so every importer gets the routed one. Left: the editor helpers unionOf, intersectionOf, differenceOf and resultShapes were replaced by booleanOf and booleanRaw, so the callers in tools/clip.ts, vegetationLine.ts and features/python/vs/miscSteps.ts changed too.

## Editor maths in geom: beam hits (module 16)

geom's beamHits.ts holds the Möller–Trumbore ray test of the beams (the AABB rejection, each ray's box shrinking to its nearest hit), routed as one call per beam set through beam_hits.rs (op 1600: the rays and the meshes' positions and indices in, the hit distance or NaN for none out). The editor's surfaceReaches keeps its cache and calls firstHits with the drawn geometries. Check: packages/geom/src/beamHitsWasm.check.ts, 1,201 cases (grid-aligned rays that hit edges and vertices, axis-parallel rays, degenerate triangles, NaN and infinite coordinates and far limits, 16- and 32-bit indices, unindexed meshes, Float32 positions), 3,122 hits, 0 mismatches. Timing: 50,000 triangles by 2,000 rays, TypeScript 1,179.4 ms, module 779.5 ms (best of 3, warm). Weak points: the module copies the positions and indices in on every call, so a small beam set (a few triangles) is slower than the TypeScript; the held-mesh option (a BVH kept in the module) was not used, so each call pays the copy again. An index past the positions is handed to the TypeScript.

## Editor maths in geom: custom shape maths (module 17)

geom's customShapeMath.ts keeps its TypeScript bodies (paintOverTs, segmentsCrossTs, selfCrossesTs) and routes each as one call through custom_shape_math.rs: paintOver (op 1700, the raster's bytes in, the painted bytes out, Math.round and the Uint8ClampedArray clamp reproduced), selfCrosses (op 1701, the whole O(n²) test in the module), segmentsCross (op 1702). Check: packages/geom/src/customShapeMathWasm.check.ts, 401 paints (alpha 0, 255 and between, with and without a mask, transparent pixels, sizes 1 to 24), 800 segment pairs (touching ends, collinear, zero length, huge coordinates), 402 outlines (362 crossing, repeated points, a closing repeat), 0 mismatches. Timing: paint 2,000 by 2,000 with a mask, TypeScript 106.6 ms, module 37.0 ms (best of 3, warm); selfCrosses on a non-crossing 2,000-point outline, TypeScript 303.4 ms, module 2.0 ms. Weak points: a 2,000 by 2,000 raster is copied in and out (about 16 MB each way), so a small paint is slower on the module; segmentsCross alone is a single test that costs more as a call than as TypeScript, routed only because the brief asks for each one. Note: a random 2,000-point outline crosses at once, so the O(n²) timing needs an outline that does not cross.

## Editor maths: hidden-line dashes, covered dimension lines, wall ground (geom 18, 19; site 29)

- ifc curve gather (2026-12-20, ifc op 28 applyFrameRuns; ifcCurves.ts curveReader.gather, read.ts): the file's circles, ellipses, trimmed curves and indexed poly curves are read ahead once per file (curves.gather), their points queued and computed in one call per flush (op 28 for the frame points, op 27 for the indexed arcs), and the walk answers from the read by id; a gathered read counts its skips when it is asked for, as the read itself would. Composite curves and anything not gathered fall back to the per-curve read. Same answers: ifcCurveBatchWasm.check.ts (op 28, 2,400 cases; 3,726 curve and frame answers over 300 made-up models, read ahead, half read ahead and none, module off and on), ifcCurveBatchReader.check.ts (300 made-up files by parseIfc, module off and on). Timing, 5,000 curve-bounded objects, curve stage, best of 3 in Node: base TypeScript 184.1 ms, module 205.8 ms; now TypeScript 174.7 ms, module 182.9 ms. The module is still a little slower, so the gather narrows the gap rather than closing it.
  **Composites gathered (2026-12-20, the IFC curve-stage team):** an IfcCompositeCurve (and IFC2X3's IfcCompositeCurve-2D) is gathered too: its segments' curves are read ahead like the others, and its points are the dedupe of those points, asked for when the id is first read, so the flush that computes them is the same one call per file (no flush of its own, where before each composite's dedupe read its points and forced one). Its none (under two points) is counted, and it is dropped from its id's curves, when that id is read, as the per-curve read counts it. Same answers, to the bit: ifcCurveBatchWasm.check.ts now also has 300 composite-heavy made-up models (nested composites, senses both ways and left out, segments on lines, polylines, trimmed circles and ellipses, indexed poly curves, a point or nothing as a segment, an empty composite, a cycle to the depth limit), 2,535 composites, 2,244 answers with points and 745 nones in the reference reading, module off, read ahead, half read ahead and none, equal; and 40 public IFC samples (775 curve answers). ifcCurveBatchReader.check.ts adds 39 public samples read whole by parseIfc, equal. Timing, 5,000 curve-bounded objects, curve stage (gather, then every curve's points), best of 3 warm: the mixed case (a third ellipses, a third indexed curves with arcs, a third indexed curves again; no composites) TypeScript 97.9 ms, module 116.9 ms (before this change: 97.3 and 114.5, so no change); the composite case (5,000 composites of a trimmed circle and a polyline, both senses) before TypeScript 373.7 ms, module 444.2 ms, now TypeScript 346.4 ms, module 427.8 ms. Neither is the case the earlier numbers used (that file was not kept), so the two rows compare before and after on the same inputs. Weak points: the module is still slower on composites (about 80 ms on 5,000): one call carries about 70,000 circle points of frames and numbers across the wire, and the arithmetic is small, so the crossing is the cost; frames and refId and numberOf stay TypeScript (a frame is needed as numbers when its circle is queued, so folding the chain would mean queuing whole chains).
- **Hidden-line dashes** (geom module 18, op 1800, `hiddenDashes.ts`): `hiddenParts` in tools/machine.ts sends every segment and the
  dash pattern in one call per redraw; the store read for the linetype stays at the call site. 10,000 segments (57,020 pieces):
  before, best of five warm (2026-12-20): TS 1.55 ms, module 5.09 ms; after: module 0.94 ms, so the module now beats TS. The
  cost was `Array.from` copying the 228,080-number answer into a JS array (4.07 ms); the answer now comes back as its
  Float64Array (the decode's own copy is 0.1 ms). Split before: pack the segments 0.32 ms, the call with its Rust and copies
  0.70 ms, Array.from 4.07 ms. Still in the caller: `hiddenParts` makes a Part object per piece (about 2.6 ms in a mimic of
  its loop, unchanged here). Check's own timing (best of three): TS 1.3 ms, module 0.7 ms. Not tried: caching the packed
  segments by identity (the pack is 0.32 ms of the 0.94).
- **Covered dimension lines** (geom module 19, op 1900, `coveredLines.ts`): `withoutCovered` in dimension.ts filters by the
  module's kept flags. 200 lines: TS 2.53 ms, module 0.79 ms.
- **Retaining wall ground** (site op 4 `heightsAt` batch, then site module 29 ops 2900–2902, `heldGround.ts`): `surfaceHeightsAt`
  gathers a wall's places into one call against a held ground (terrainOf's memo drops it when an entry is replaced or evicted;
  a FinalizationRegistry token is the safety net). 200 sections (600 places) on a 50,000-point terrain: held 0.14 ms; TS
  place by place 0.12–0.65 ms; the copying batch (terrain re-sent each call) 15.3 ms, so only the held path is used. Non-finite
  places hand off to TypeScript. Not yet held: heightsAt's other callers (contourLines, gridCells). No editor-level Node check:
  siteModel.ts loads i18n.ts, which needs Vite; the package checks (`groundBatchWasm`, `groundHeldWasm`) cover the maths.


**Simplify, section contours and wall openings (vwx, 2026-12-20).** simplifyMesh (decimate.ts, op 120), contourAt (contours.ts, op 918) and the wall rework (wallCutPlan.ts reworkPlan, op 1450: a wall's holes closed then cut in one call) are routed to vwx.wasm, each with its TypeScript kept as the fallback and reference (simplifyMeshTs, contourAtTs, reworkPlanTs). Checks: decimateWasm.check.ts (1,210 made-up meshes), contoursWasm.check.ts (1,663 made-up lists), wallCutPlanRework.check.ts (2,902 made-up walls): all 0 differences. A final sweep of all 305 vwx and dependent checks passed. Timings, warm: simplify on a 190k-triangle grid at keep 0.5, TypeScript 1,199 ms, module 369 ms; contours on a 920k-triangle grid, TypeScript 54 ms, module 19 ms; a wall of 50 openings (cut), TypeScript 2.1 ms, module 1.7 ms, closed 2.6 against 1.1 ms. The wall timing is small; the old quadratic cost grows with the parts. Not reached: a document-level editor check with the module on and off (vwx has no Node editor harness for Simplify Mesh or a section; the routed-versus-TypeScript checks cover the maths).

**Scene Shop cut list and flats (shopcuts, 2026-12-20; stage module 52, shop_cutlist.rs and shop_flats.rs).** Checks:
shopCutlistWasm.check.ts (253 cut cases, 204 also against main's cutlist.ts; 247 nest cases, all against main; costOf and
cutListOf) and shopFlatsWasm.check.ts (403 flat cases, 388 against main; 405 platform cases, 386 against main; legPositions,
joistCount, sheetPieces), all equal to the bit with the module answering and none handed to TypeScript. main's files are
frozen as shopCutlistMain.ref.ts and shopFlatsMain.ref.ts (check-only). Two accidents fixed in TypeScript and noted here:
a quantity that is not finite, a panel of a non-finite size, and a depth that is not finite used to loop forever; they now
give no pieces, no sheets and no legs (the module does the same). Timing, warm, best of 3, Node: cutStock of 3,000 pieces
TypeScript 9.84 ms against module 2.77; nestSheets of 2,000 rectangles 7.09 against 1.20 (module faster). platformParts of
2,000 platforms TypeScript 3.28 ms against module 11.52; flatParts of 2,000 flats 1.13 against 7.83. The flats are slower
in the module: each call is one crossing of a small object of strings and numbers, and the answer is a list of objects
the module writes and JavaScript makes again; the cost is the crossing, not the arithmetic. The likely fix is one call per
list of pieces (flatParts for every piece in the window at once), not a faster crossing. Not gated; left as it is.

## Editor maths in geom: the CAD plug-in LISP curves (module 20)

The curve maths of the CAD plug-in LISP runtime (features/cadplugins/lisp/vla/curves.ts, the vlax-curve-* functions and the
geometry IntersectWith and Offset use) moved to geom's lispCurves.ts, with the TypeScript bodies (pointAtTs, distAtParamTs,
paramAtDistTs, closestParamTs, firstDerivTs, secondDerivTs, intersectionsTs, offsetGeoTs, geoLengthTs, geoAreaTs, geoPlanarTs)
kept as the fallback. Routed to geom.wasm through lisp_curves.rs (module 20, ops 2000 to 2010): the batch forms take many
parameters, distances, points or a whole intersection in one call (pointsAt, distsAtParams, paramsAtDists, closestParams,
firstDerivs, secondDerivs), and the single functions are the batch of one. A curve crosses as a Float64Array (line, polyline,
arc; the encoding is at the top of lisp_curves.rs). Input with a number that is not finite, or a curve the module does not read,
is handed to the TypeScript, which throws its own error (a NaN parameter on a polyline is a TypeError there).

Checks: packages/geom/src/lispCurvesWasm.check.ts (900 seeded curves of lines, arcs, circles and polylines at three scales, 17,954
parameter sets at and past the ends, 6,030 intersection pairs from random and built tangent, coincident, parallel and end cases,
63 non-finite single calls and 7 odd curves against every function, outcomes compared including thrown errors): 0 differences,
239 hand-offs; src/features/cadplugins/lisp/vla/curvesRoute.check.ts (500 curves, 1,203 pairs, 5,000 parameter sets) checks the
routed curves.ts against main's maths frozen in curvesMain.ref.ts (check-only, never imported): 0 differences, 30,203 module
calls. curves.check.ts (98 checks) and builtins/vla.check.ts (256) pass.

Timing, warm, best of three (lispCurvesWasm.check.ts): 2,000 pointAt on a 300-vertex polyline, TypeScript 23.4 ms, module 33.9 ms;
2,000 closestParam on the same, TypeScript 49.7 ms, module 56.7 ms; one pointAt on a line, TypeScript 0.13 µs, module 1.25 µs.

Weak points: the module is slower on these. Each call copies the curve in and the answer out, and the Rust builds the polyline's
segments again for every parameter (as the TypeScript does), so a batch of many points on a long polyline spends its time in
that rebuild; computing the segments once per batch is the first thing to try. A single call on a line is dominated by the copy.
The LISP functions call one parameter at a time, so the routed single calls pay the crossing each time; the batch forms are there
for a caller that loops.

## Editor maths in geom: the CAD plug-in LISP command geometry (module 28, team lispcmds, 2026-12-20)

The pure geometry of the LISP commands (features/cadplugins/lisp/builtins/commands/modify.ts and draw.ts) moved to geom's
lispCommands.ts: sideOf (which side of a directed segment), distToSegment, trimLine (the line cut at a point, keeping the
part that holds the pick), sweepCcw and arcWithRadius (the arc's start and sweep, and the arc through a radius). Each export
runs in rust/src/lisp_commands.rs (module 28, ops 2800 to 2805) and falls back to its ...Ts body until the module is handed
over or on a non-finite input. The batch form distsToSegments (op 2805) gives the distance from one point to every segment
of a polyline in one call; offsetShape's polyline loop uses it. The editor files keep their parsing, guest document and
messages; the editor's own sideOf, distToSegment and trimLine copies are gone, and draw.ts keeps arcThrough, which needs
circumcentre (still TypeScript). Main's copies are frozen in lispCommandsMain.ref.ts (check-only).

Checks: packages/geom/src/lispCommandsWasm.check.ts, 1,500 seeded cases of each of sideOf, distToSegment, sweepCcw,
arcWithRadius and trimLine (lines, zero-length segments, collinear and parallel points, radii too small or exact,
huge, tiny and signed-zero coordinates), 60 batches of up to 40 segments, and 5 non-finite cases handed to the TypeScript:
15,072 checks, 0 differences against the TypeScript and against main. Every cadplugins check passes (31 files, the log of
the run is in the scratchpad lispcmds-checks.log).

Timing, warm, best of three (lispCommandsWasm.check.ts): distsToSegments over 2,000 segments, TypeScript 0.08 to 0.23 ms
against module 0.11 to 0.12 ms (noisy at this size); sideOf 20,000 calls, TypeScript 0.31 to 0.36 ms against module 10.4 ms.
Part 2 (2026-12-20, same team): arcThrough (with its circumcentre, op 2806), offsetShape (op 2807, the parallel of a line,
circle, arc or polyline; the object's guards stay in the editor), joinChains (op 2808, the pieces joined onto the first, with a
group per object so a picked object joins once), corner (op 2809, the meeting point and the two unit directions), ringFaces
(op 2810), hitsOnLine (op 2811, one call over every edge of the cutting set), linePieces (op 2812) and intersectPts (op 2813,
core.ts's INTERSECT with its segment flag). Checks: lispCommandsWasm.check.ts now 36,672 checks, 0 differences against the
TypeScript and against lispCommandsMain.ref.ts, with 1,200 seeded cases of each new command (collinear and parallel points,
closed and open polylines, zero-length pieces, too-small radii, duplicate picks, huge and tiny coordinates); 125 closed joins
and 175 null offsets among them. All checks in the LISP command set pass (command, extra, core, kit, and the rest).

The single-call forms are about 30 times slower on the module, because each call copies its numbers in and out for a
few multiplies; the editor calls sideOf once per offset, so the cost is small in use. The batch is the fix to keep to.

## Editor maths in dxf: the CAD plug-in LISP colours and angles (dxf 170 to 175)

The colour and angle helpers of the CAD plug-in LISP runtime's DXF view (features/cadplugins/lisp/dxf.ts: parseCss, cssOf,
aciOf, exactAci, arcAngles, ellipseAxes and the index table) moved to dxf's lispDxf.ts, routed through lisp_dxf.rs (ops 170 to 175),
with the TypeScript bodies (parseCssTs, cssOfTs, aciOfTs, exactAciTs, arcAnglesTs, ellipseAxesTs) as the fallback. The LISP file
keeps AutoLISP's messages (`bad colour: ...`, `bad colour index: ...`); the package returns null for a bad colour. The index table
is the public chart's values as the LISP file had them: read.ts's aciColor is a different table (32 indices differ, see the
ledger's open question in docs/formats/dxf.md), so the two are not routed to each other.

Checks: packages/dxf/src/lispDxfWasm.check.ts (the chart's 255 colours both ways, 20,000 seeded colours in hex of both cases and
the short form, 17 texts that are no colour, indices from 0 to 256 and not whole, 4,000 seeded angle sets and 3,000 ellipses, and
non-finite values): 40,255 colours, 39,159 angle and ellipse cases, 0 differences. src/features/cadplugins/lisp/dxf.check.ts
(131 checks) passes with the routed functions.

Timing, 20,000 calls, best of three, warm: parseCss TypeScript 2.8 ms, module 10.2 ms; aciOf 14.9 ms against 32.4; cssOf 3.4
ms against 18.3; arcAngles 1.4 ms against 15.4.

Weak points: every one is slower on the module, because each call crosses its text or numbers in and its answer out, and the
arithmetic is a few dozen operations. Routed anyway for parity; a caller that asks for a colour per entity pays the crossing each
time. entToDxf, dxfToNew, dxfTypeOf, lookOf and plainMtext (a regex pass over MTEXT) stay in TypeScript: they read the editor's
objects or are string work the module would only copy.
## Render maths: the sky (astro module 5, ops 501 and 502, 2026-12-20, team M)

- **Sky pixels and the sun in them** (astro `sky.ts`, `rust/src/sky.rs`): `skyPixels` (op 501: the physical sky, gradient,
  colour and studio, with the ground under the horizon, per texel) and `skyWithSunPixels` (op 502: the sun's disc laid into
  a sky, per texel acos) run whole in one call each. The editor's `features/render/sky.ts` keeps the sun's place and colour
  and the three.js textures; the pixels come from the module once `astro` is in use (`withWasm`, started by skyTexture).
  Checks: `packages/astro/src/skyWasm.check.ts` (1,628 cases: 500 seeded skies over every kind and widths 1 to 100, sun
  directions above, below, on the horizon, at the zenith and nadir, non-finite inputs, 300 suns over skies) and
  `features/render/skyMain.check.ts` against main's sky frozen as `skyMain.ref.ts` (722 cases: skyTexture and skyWithSun
  over sunState for the year, latitudes from the poles to the equator), all 0 differences. `sky.check.ts` still passes.
  Timing, warm, best of five in Node: a 512-column physical sky, TypeScript 32 ms, module 46 ms; the sun laid into it
  (radius 3), TypeScript 1.9 to 2.0 ms, module 2.2 to 2.3 ms.
  **Weak points:** the physical sky is slower in the module (46 against 32 ms): each texel calls exp, pow and acos through
  js:: (the engine's own Math, reached as imports), and the crossing and the Float32 stores add to it. The sun laid into it
  is slower too, by about 10%. Likely cost: the per-call import into the engine's Math. Not optimised yet (parity first).

## Render maths: the panorama unroll (geom module 22, op 2201, 2026-12-20, team M)

- **Panorama rows** (geom `panorama.ts`, `rust/src/panorama.rs`): `unrollRows` fills a range of rows of an equirectangular
  picture from six cube sides, each pixel bilinear between its four nearest and rounded as a Uint8ClampedArray stores it.
  The editor's `unroll` (features/render/panorama.ts) packs the six sides into one run of bytes and sets the module's rows
  into the picture; exportPanorama's slices are one call each. Checks: `packages/geom/src/panoramaWasm.check.ts` (400 seeded
  cases over sides of 1 to 33 px with flat, 0-to-3 noisy and full-range bytes, panoramas 2 to 128 px wide, odd heights,
  headings in two turns, empty, one-row and sliced ranges, NaN and infinite headings; 804 cases in all with the fixed ones),
  and `features/render/panoramaMain.check.ts` against main's unroll frozen as `panoramaMain.ref.ts` (201 cases, 0 differences).
  `panorama.ts` itself loads the app's CSS and dialogs, so Node cannot import it; its routed glue is repeated in the check.
  Timing, best of three: the export's 32 slices of 64 rows (4096 × 2048, sides of 1024 px), TypeScript 1,145 ms, module
  348 ms; the whole picture in one call, 1,155 ms against 338 ms. The slices re-send the six sides each time (24 MB), which
  is inside the module time above. Not a weak point.
- site embeds geom (site/rust depends on rodeo-geom), so site.wasm was rebuilt with geom's; its bytes did not change.

## Render maths: the camera paths (geom module 23, ops 2301 to 2313, 2026-12-20, team M)

- **Camera paths** (geom `animationPath.ts`, `rust/src/anim_path.rs`): along, pointAt, locate, spanTime, spanDistance,
  cameraAt, cameraAtMany (a list of times in one call), keyAt, arcDegrees (arc's points and keyframes), orbitPath, walkPath,
  routeTooClose and runsThrough. A path crosses as its type code, its points (Float64Array, x y z a vertex) and its keys
  (seven numbers a key, a target flag included). A path with fewer than two keys, or a key not at a whole vertex, stays in
  the TypeScript. The editor's `features/render/animationPath.ts` keeps the keyframe edits, spin, saved views and the record's
  text, and re-exports the maths from geom. Checks: `packages/geom/src/animationPathWasm.check.ts` (5,506 cases, 0 differences:
  500 seeded paths with coincident points, closed loops, keys none to six, speeds and angles beyond their ranges, NaN speeds,
  times from below 0 to above 1 and NaN; 300 arcs, orbits, walkthroughs and route clearances; non-finite points) and
  `features/render/animationPathMain.check.ts` against main's animationPath frozen as `animationPathMain.ref.ts` (4,801
  cases over cameraAt, keyAt, keyTime, add, delete and set keyframe, orbit, walk, route, spin, fit, views and the record's
  text, 0 differences). `animationPath.check.ts` still passes.
  Timing, warm, best of three in Node, 300 points and 40 keys: cameraAt over 10,000 times one call at a time, TypeScript 74 ms,
  module 172 ms; cameraAtMany over the same times in one call, 77 ms.
  **Weak points:** one call at a time is slower in the module (172 against 74 ms): each call crosses the path (300 points,
  40 keys) and walks it again in Rust, and the crossing of the path dominates. The batch is level with the TypeScript. Next
  step if it matters: keep the path in the module (a held path, as held geom edges) so a call sends only the time.
  **Fixed TypeScript accident (rule 8):** runsThrough and routeTooClose cut each segment into `ceil(length / 100)` pieces, which
  for an infinite length never ends (k < Infinity). The TypeScript and the module now take an infinite count as one piece
  and NaN as none, as NaN already gave (`pieces` in animationPath.ts and anim_path.rs).
- Module numbers: the panorama is geom module 22 (op 2201) and the camera paths are module 23 (ops 2301 to 2313), since
  modules 20 and 21 are taken on the integration branch (the LISP curves and Make 2D).
- **Not yet routed:** spinPath and fitDistance (still TypeScript in the editor; each is a few lines).

## Editor maths in geom: dimension layout (module 25, ops 2501 to 2511, 2026-12-20, team dims)

The dimension layout and the Object Info measures moved from the editor's `src/app/dimension.ts` into geom as
`src/dimensionLayout.ts`, the Rust in `rust/src/dimension_layout.rs`. Each layout is one call (ops 2501 dimensionLayout,
2502 frameLayout, 2503 seriesLayouts, 2504 ordinateDrawing, 2505 radialLayout, 2506 diameterLayout, 2507 angularLayout, 2508
angleArc, 2509 arcLengthLayout), answered as a Float64Array that the package turns into the same objects, key order and all;
measureShape goes one shape a call (2510), measureShapes is the batch (2510 over many shapes), pathLength is 2511. The
TypeScript bodies stay as `...Ts`. Text formatting stays in the editor: `dimensionValue` (units) is in
`web/src/app/dimension.ts`, which re-exports the package; the package sends the module the value's character count only.
`tools/dimension.ts`'s `drawings` calls the package's `placedDrawings` (the value formatter passed in).

Kept in TypeScript, not routed on their own (each is a few multiplies, the crossing costs more): constrainedAxis,
dimensionFrame, normalOf, ordinateFrame, ordinateLength, angleValue (a `toFixed`), linearDrawing (objects only),
ellipsePerimeter (the module has its own inside the measure batch). withoutCovered uses module 19 (`keptSegments`),
already routed. The module's ellipseArcLength (Simpson, 512 steps) is inside the measure batch.

Not reused: `packages/dxf/src/dxfDimension.ts` lays out a DXF DIMENSION entity's groups from a document's facts, a
different computation, so nothing in it was shared and no DXF output changed.

Checks: `dimensionLayoutWasm.check.ts` (42,001 seeded cases: every layout kind, coincident and collinear points, zero-length
and parallel lines, a cursor at the centre, zero and whole-turn sweeps, huge and tiny coordinates, scales of 0, negative, NaN
and Infinity, texts of several lengths including astral characters, 4,000 measured shapes of each kind, 2,000 path lengths),
every case run strictly so each routed op reaches the module, 0 differences against the TypeScript bodies and against main's
frozen pure functions (`dimensionLayoutMain.ref.ts`, check-only, copied from the base 8a81afc33; main has since moved to a
layout without packages, its withoutCovered inlines the same covers test). Existing checks still pass: `src/export/dxf.check.ts`,
`src/app/exteriorDims.check.ts`, `packages/dxf/src/dxfLayoutWasm.check.ts`. Timings are in Weak points.
## Editor maths in geom: 2D tool hit tests (module 26, ops 2601 and 2602, 2026-12-20, team hittests)

The reshape tool's per-pointer-move picks (`src/app/tools/reshape.ts`: vertexAt and midpointAt through `nearest`, and
`edgeAt`) moved into geom as `toolHits.ts` and `rust/src/tool_hits.rs`. The editor passes the view as six numbers
(`View.flat()`: centre, scale, half the canvas, rotation) and each target's points as flat x, y pairs with offsets, so
one call maps every point to the screen and scans them. Ties keep the first found, as before. The editor flattens the
targets on each move: no held handle yet (the per-move flatten is in the timings below). Not ported in this team: split's
`crossings`, `wallCrossings` and `sideOfShape`, select's `planBounds`, `scaleTo`, `polygonSelect`, `marqueeSelect`,
`groupPath`, and poly's `boundaryAt`.

Split (same team, later the same day): `wallCrossings` (module op 2603, the walls a cut line crosses, from one flat list of
their four numbers each) and `sideOfShape`'s core, `sideOfOutline` (op 2604, the side of an outline's points, closed or
open). The editor keeps the scene reads (the layer's visible walls, the outline from `shapeOutline`). Checks: 800 seeded
wall cases (118 with a crossing; degenerate walls, parallel walls, a line from a point to itself, NaN) and 800 seeded side
cases (open and closed outlines of 0 to 12 points, repeated and collinear points, NaN), each answered by the module, the
TypeScript body and main's copy (`mainWallCrossings`, `mainSideOfOutline`): 0 differences, every case reached the module.
Not ported, and why: `crossings` (its work is `intersections` and `splitAtAll`, geom's cutting, already in geom; the rest is
scene reads), select's `planBounds` (scene reads), `groupPath` (document reads, runs on a click), `polygonSelect` and
`marqueeSelect` (run on release, over scene entries), and poly's `boundaryAt` (its `innerBoundary` and `outerBoundary` are
already geom module 3; the rest is `layerGraph`, a scene read). `scaleTo` is a few multiplies per move, so a module call
would cost more than it saves.

Timing, warm, ms a move (5,000 / 50,000; the walls are a band of one wall per 0.5 units, the cut a line across it):

| case | main | TypeScript body | module |
|---|---|---|---|
| wall crossings, 5,000 walls, flat list held | 0.05 | 0.010 | 0.035 |
| wall crossings, 50,000 walls, flat list held | 0.41 | 0.095 | 0.495 |
| side of outline, 5,000 points, held | 0.14 | 0.13 | 0.035 |
| side of outline, 50,000 points, held | 1.36 | 1.32 | 0.31 |

The wall case is slower on the module at both sizes: the call copies the whole list in (a new Float64Array for each call),
and that copy costs more than the crossings. Kept, not gated (parity first). The editor flattens the walls on each move,
which these timings leave out. A held handle for the walls would remove the copy (the next step if the cut tool shows it).

Checks: `packages/geom/src/toolHitsWasm.check.ts` (run from `web/`): 1,500 seeded cases (views unrotated, rotated, zoomed
1e-6 to 1e6 and off-centre; empty, one- and two-point lists; ties; zero-length edges; NaN pointer, reach and rotation; the
vertices and the midpoints) plus 8 hand-picked ones, each answered by the module, the TypeScript body and main's frozen
picks (`toolHitsMain.ref.ts`). 0 differences; every case reached the module. Existing `src/app/tools/polyClose.check.ts`
passes.

Timing, warm, one polyline of 5,000 or 50,000 vertices, one pointer move per call, from the same check run after the
TypeScript body's inlining (ms a move; `main` is the pre-port per-vertex `env.view.toScreen` code):

| case | main | TypeScript body | module |
|---|---|---|---|
| nearest, 5,000, flat lists made each move | 0.27 | 0.12 | 0.05 |
| nearest, 5,000, flat lists held | | 0.09 | 0.03 |
| edge, 5,000, held | 0.27 | 0.17 | 0.04 |
| nearest, 50,000, flat lists made each move | 1.82 | 1.02 | 0.42 |
| nearest, 50,000, held | | 0.86 | 0.27 |
| edge, 50,000, held | 2.77 | 1.70 | 0.38 |

Held saves the flatten, not the copy: a call still copies the list into its message, so held is the module's floor at
about 0.03 ms (5,000) and 0.27 ms (50,000). The TypeScript body alone is faster than main (no point object per vertex).
No weak point against main in these cases: the module is faster than main at every size, and so is the TypeScript body.

## Editor maths in geom: solid tools, Push/Pull (module 30, ops 3003 to 3005, team solidtools, 2026-12-20)
geom's solidTools.ts holds the pure maths of tools/pushPull.ts, routed through rust/src/solid_tools.rs (module 30; ops 3001 and 3002 are frame_boxes and mesh_place, so the solid tools start at 3003): `ringLines` (op 3003, the lines a ring and its copy make, drawn while the pointer sets the distance), `ringSlabsOf` (op 3004, each shape's outer ring and holes as slabs, through solid.rs's ring_slab and nested_rings, which are now pub(crate)), and `aboveLayer` (op 3005, a solid's faces with z lowered by the layer's elevation; the editor passes the elevation in). The boolean (vwx csg's subtract and union, withSlab) stays in the editor: it is vwx's csg, not geom's maths, and geom does not link csg. Check: packages/geom/src/solidToolsWasm.check.ts, 3,000 ring-line cases, 3,000 slab cases (629 shapes with holes, 343 messages handed back as they are: no area, crosses itself), 3,000 layer cases, 0 differences against the TypeScript bodies and main's frozen copy (solidToolsMain.ref.ts), every case reaching the module (strict). Inputs: convex, concave, holes inside holes, two shapes side by side, coplanar and duplicate rings, collinear and near-zero rings, 3 to 40 corners, NaN corners, scales from 1e-3 to 1e4, distances above, below and at 0. Timing, warm, per call (TypeScript / module, one run of the check): ringLines on 96 corners 0.020 / 0.016 ms; ringSlabsOf 0.083 / 0.040 ms; aboveLayer on 5,000 faces 0.15 / 2.36 ms. Weak point: aboveLayer is slower on the module, 15x: the answer is one flat array of 45,000 numbers, but the editor takes it as one number[] per face, so the module side pays a Float64Array copy per face (5,000 Array.from calls) on top of the copy in and out. The fix to try is to return the flat faces and let the editor's addMeshes take a flat list; not gated, the brief keeps the port. The ring calls copy the rings in each time; a 96-corner ring is cheap either way.

## Studies: per-frame cost before the draw helpers move (sitekit, team V, 2026-12-20)
Not ported in this pass. Timed with astro.wasm and site.wasm both loaded under Node (the real before state): `drawFramesNow` with 120 default-setting frames per kind, best of 2 warm. Per frame: sunSection 0.14 ms, tideForces 0.64, tideLevels 1.48, tideChart 12.1, climateChart 0.09, moonPhases 0.73, daylight 0.59, moonPath 0.88, windRose 0.08, groundSection 1.11, groundBlock 0.90, soilTexture 0.11, shadowPlan 33.0 (120 frames: 17, 77, 177, 1,452, 11, 87, 71, 106, 10, 133, 108, 13 and 3,964 ms). Without the wasm loaded, shadowPlan was 62 ms a frame and tideChart 12.6 ms, so the astro module is already doing most of the work.
Where the time goes: a profile of tideChart and shadowPlan with the modules loaded puts nearly all the time in wasm functions (one module, the profile cannot tell astro from site); the TypeScript helpers show about 0.2 s in total (rCopy and copyMessage 0.14 s, bounds 22 ms, curveRuns 39 ms, moonDisc 23 ms). So porting draw.ts and kit.ts's maths alone would not move shadowPlan or tideChart; the lever is inside astro's grid trace and the batch sun and tide calls, or fewer frames rebuilt (a frame whose settings repeat is drawn once in drawFrames, not in drawFramesNow). Weak points: a kind's frame is one `build` call, so any module call inside it pays its copies per frame; the small kinds are 0.1 to 1 ms a frame, where a per-call copy of the same size would cost about as much.

### Studies: the draw and kit maths (site module 30, ops 3001 to 3006, sitekit, 2026-12-20)
draw.ts and kit.ts's number work moved to `site/rust/src/draw_kit.rs`: `arcPoints` (3001), kit's `sector` (3002), the point box that `bounds` ends with (3003, `boxOf`), a text's four corners (3004, the corners only; the width and height stay in TypeScript), moonDisc's limb and terminator (3005, `moonLimb`) and sunDisc's twelve rays (3006, `sunRays`). Each TypeScript body is kept as `...Ts` (arcPointsTs, sectorTs, boxOfTs, moonLimbTs, sunRaysTs). Labels, pens and fills stay in TypeScript. Check: `site/src/drawKitWasm.check.ts`, 17,510 comparisons against main's bodies frozen in `drawKitMain.ref.ts` (boundsMain, sectorMain, moonLimbMain, sunRaysMain, arcPointsMain): 1,500 arcs and limbs, 800 point boxes with non-finite points, 400 seeded drawings of every item kind, each with the module in use and with it off, and each module answer also asked with wasm.strict; 0 failures. The degenerate cases (zero and NaN sweeps, zero radius, an empty drawing, an infinite sweep, which throws a RangeError in main and in the module's hand-back) agree.
Timing (after the port, same method as the before numbers above, 120 frames of default settings, best of 2, astro and site modules loaded): sunSection 0.13 ms a frame (16 ms per 120), tideForces 0.62, tideLevels 1.38, tideChart 12.05, climateChart 0.10, moonPhases 0.79, daylight 0.65, moonPath 0.86, windRose 0.09, groundSection 1.15, groundBlock 1.01, soilTexture 0.15, shadowPlan 31.46 (3,775 ms per 120). The before numbers were within 10 percent of these, so the routed helpers cost nothing measurable on the heavy kinds, and they do not speed them up either. Warm, best of 3 (drawKitWasm.check.ts): an arc of 360 degrees (91 points) TypeScript 10.4 ms and module 11.8 ms per 2,000 calls; bounds of 60 items main's TypeScript 0.7 ms and routed 1.4 ms per 500. Weak points: each call copies its numbers in and out, so one arc or one box is slower on the module; `bounds` now gathers every point in a list before the box op, which copies the whole list. Not routed yet: the per-kind geometry of the study kinds (the next part of this team's brief).
### Studies: the ground layer's marks (site module 40, op 4001, team site, 2026-12-21)
ground.ts's patternMarks split in two: `patternSegs` routes the marks' segments to `site/rust/src/ground_hatch.rs` (the sixteen patterns' scatter, level lines, brick courses, hatching and rings, the same hash and the same order of strokes), and `patternSegsTs` is the body it answers to. `patternMarks` wraps the segments in one strokes item as before; drawLayer's fill and edge stay in TypeScript. Check: `site/src/groundHatchWasm.check.ts`, 1,500 made-up outlines across the sixteen patterns (9.5 million numbers compared, each with Object.is, 0 differences), and the degenerate outlines answered the same way. Weak point: TypeScript builds an object per point, so the module's time is mostly the decoding (0.34 ms against 1.56 for a dots column of 5,335 marks).

### Studies: the tide forces' label placement (site module 41, op 4101, team site, 2026-12-21)
tideForces.ts's `label` (its clearOf and insideSea) moved to `site/src/studies/tideLabel.ts`: `placeLabel` routes the first clear spot to `site/rust/src/tide_label.rs` (the scene's discs, placed boxes, bulge dots and pull lines cross in one list per label), and `placeLabelTs` is the body it answers to. The kind pushes the text and the box. Check: `site/src/studies/tideLabelWasm.check.ts`, 1,926 placements in made-up pictures (1,891 found a spot), each compared on the anchor (Object.is), alignment and box; degenerate pictures through the routed call; 0 differences. Weak point: the whole scene crosses on every label, so the module is slower on a run of 12 (0.137 ms against 0.106).

### Studies: the tide levels' shore (site module 42, op 4201, team site, 2026-12-21)
The shore of Tide Levels (the profile in metres, its scales and exaggeration, and the outlines of the two water bands and the sea, on paper) moved to `site/src/studies/tideShore.ts`: `shoreFrame` routes to `site/rust/src/tide_shore.rs`, `shoreFrameTs` is its body. Check: `site/src/studies/tideShoreWasm.check.ts`, 1,500 shores (three kinds, slopes, crest settings, sizes, small and large ranges), 61,408 values compared with Object.is, 0 differences. The kind's level names, zones, figure and words stay in TypeScript (as in the earlier study kinds).

### Studies: the springs and neaps of a tide span (site module 43, op 4301, team site, 2026-12-21)
springsAndNeaps (tideChart.ts) moved to `site/src/studies/tideExtremes.ts`, routed to `site/rust/src/tide_extremes.rs`. Check: `site/src/studies/tideExtremesWasm.check.ts`, 1,505 spans (alternating, runs of one kind, none, one water, two waters), 51,666 values compared, 0 differences. Weak point: the module is about ten times slower on a month of waters (0.0091 ms against 0.0009), because three arrays are built and the answer rebuilt per span.

## Theatre scenes: scene transitions (team U, 2026-12-20; stage module 53, ops 5301 to 5308)

`transitions.ts` moved into `stage/src/transitions.ts` (the whole file, with its `...Ts` bodies). The editor's
`features/theatre/scenes/transitions.ts` is now a one-line re-export. Rust: `stage/rust/src/transitions.rs`.
- Ops: posesAt 5301 (one entry per id, in TypeScript's union order), footprint 5302, overlap 5303, clashesAt 5304 (one
  scrub step), sweep 5305 (the whole change, all samples, in one call; the TypeScript keys the pairs by id as before),
  moveMatrix 5306, spikes 5307 (scene a's pieces on stage, with the stage frame), rectangleOf 5308 (null when not a rectangle).
  The pieces go across as one table of 15 numbers a piece (footprint, base pose, scene a's pose, scene b's pose).
- Checks: `stage/src/transitionsWasm.check.ts`: 206,994 comparisons, 101,828 answers from the module (52,301 clashes among
  them), 0 differences against `transitionsTs` (the `...Ts` bodies) and `transitionsMain.ref.ts` (main's file, frozen).
  Seeded inputs: overlapping, touching and disjoint pieces, quarter and odd turns, zero, negative and NaN sizes, 40 pieces,
  ids missing from one scene, ids that are not pieces, flown-out poses, NaN coordinates, sweeps at steps 0, 1, 2, 2.5, 10,
  24 and NaN. The editor's `transitions.check.ts` passes.
- Timings (best of three warm, Node): sweep of 40 pieces TypeScript 7,326 µs, module 792 µs; one scrub step (clashesAt, 40
  pieces) 280 against 32 µs; spikes of 40 pieces 7.6 against 7.8 µs; posesAt of 40 pieces 3.9 against 6.7 µs; overlap of
  two quads 0.30 against 0.73 µs.
- Weak points: posesAt and overlap are slower in the module than in TypeScript: each call crosses a table, and the
  arithmetic is a few dozen operations. The editor calls overlap from nowhere (only the check does); the scrub step runs
  clashesAt, which does its overlap tests inside the module. posesAt is one call a scrub step beside clashesAt; a later
  port could fold posesAt into clashesAt.
- Left as TypeScript: sceneDiff (it words the shift plot's rows through the caller's `format`), spikeLegs, isStill,
  crewEstimate and the turn and distance helpers. They are a few lines each and build strings.
- Not handled: a piece id that is an inherited key of a plain object ("constructor", "toString") reads the inherited
  value in the TypeScript bodies, and the table reads it as NaN. The checks use no such ids.

## Theatre patch: DMX sums (team U, 2026-12-20; stage module 54, ops 5401 to 5405)

`dmxPatch.ts` moved into `stage/src/dmxPatch.ts` with its `...Ts` bodies, and the helpers it needs (`UNIVERSE_SIZE`,
`spanOf`, `isPatched`, `compareText`) moved with it: the editor's `patch.ts` imports and re-exports them, and the editor's
`dmxPatch.ts` is a one-line re-export. Rust: `stage/rust/src/dmx_patch.rs`.
- Ops: patchIssues 5401 (the problems, in the order the TypeScript adds them), universeCells 5402 (each address's state),
  patchRun 5403 (each row's channel number, universe and address, and the devices it lands on), freeStart 5404, and
  nextConflict 5405 (the scan; patch order is sorted in TypeScript). Strings stay in TypeScript: a channel's trimmed text and
  an id each cross as a code, so duplicate ids find the same row a Map of the rows finds (the last one).
- Left as TypeScript: patchOrder and the sorts (they compare channels with `naturalCompare`, which is localeCompare with
  ICU options, not portable to Rust), unpatched, nextChannel, universeCells' id lists (strings), patchRun's row objects
  (the spreads keep each row's keys in order).
- Checks: `stage/src/dmxPatchWasm.check.ts`: 20,848 comparisons, 10,424 module answers (7,990 problems and 97 landed
  devices among them), 0 differences against `dmxPatchTs` bodies and main's `dmxPatchMain.ref.ts` (frozen, with the four
  helpers it used). Seeded rows: unpatched devices (universe or address 0 or NaN), addresses on both sides of 512,
  footprints of 0 to 600 and fractions, channels with spaces, blanks and duplicates, repeated ids, runs with every field
  choice and odd starts and increments, missing ids, skip sets, spans of 0, fractions and NaN. The editor's
  `dmxPatch.check.ts` and `patch.check.ts` pass.
- Timings (2,000 rows, best of three warm): patchIssues 561 µs TypeScript against 791 µs module; universeCells 142 against
  150 µs; nextConflict 5,245 against 5,307 µs (both dominated by the TypeScript sort); freeStart 59 against 84 µs.
- Weak points: patchIssues and freeStart are slower in the module. patchIssues' work is small (the inner loop stops at the
  first device past the address), and the module's events come back to be replayed into Sets in TypeScript, which costs
  as much as the pairs did. freeStart builds a 514-entry table per universe in the module as the TypeScript does, and its
  call crosses the rows. nextConflict's module part is a scan over flags; the sort decides its time.

## Theatre docs: the Magic Sheet (team U, 2026-12-20; stage module 55, ops 5501 to 5504)

`magicSheet.ts` moved into `stage/src/magicSheet.ts` (the whole file; it already imported only stage modules). The
editor's `features/theatre/docs/magicSheet.ts` is a one-line re-export. Rust: `stage/rust/src/magic_sheet.rs`.
- Ops: dotsOf 5501 (each channel's mean stage point, from the members' focus or hanging point), clearSpot 5502, boxCore
  5503 (boxOf's numbers: the bubbles placed, pushed apart, the clear spots, the box's size and each bubble's centre) and
  packRows 5504 (magicLayout's row offsets and the sheet's right and bottom edges). boxOf and magicLayout compose these;
  they have no operation of their own.
- Left as TypeScript: the grouping (systemsOf, its names and the colour words), mostColour, wrap, the legend, the colour
  chips, the drawing's objects and the page's centring transform. They are strings or a sort.
- Checks: `stage/src/magicSheetWasm.check.ts`: 4,593 comparisons, 2,244 module answers over 8,366 made-up fixtures, 0
  differences against the TypeScript bodies (dotsOfTs, clearSpotTs, boxCoreTs, packRowsTs), against main's magicSheet.ts
  (`magicSheetMain.ref.ts`, frozen; its clearSpot, dotsOf and boxOf exported for the check), and with the module handed back
  (the whole sheet on the TypeScript path, against main). Seeded fixtures: channels on one point and spread over 16 m, blank,
  spaced and repeated channels, unchanneled instruments, focus and hanging points, NaN focus, all three groupings, pages of
  120 to 800 mm, bubbles of 3 to 12 mm, frames at the quarter turns and odd angles, sheets of 0 to 80 fixtures. The
  editor's `magicSheet.check.ts` passes.
- Timing, a magic sheet of 500 fixtures (best of three warm, Node): module 832 µs, TypeScript 3,666 µs.
- Weak points: none measured. clearSpot runs only inside boxCore's module path, so on its own (one call) it is a
  crossing for a few hundred operations; its TypeScript body is not timed separately.

## Site model redraw assembly (site module 50, ops 5001 to 5006, siteattr, 2026-12-20)

siteModelParts.ts holds the pure lists the site model's redraw draws; siteModel.ts turns them into shapes and looks.
Ops: 5001 contourPlan (one surface's contour lines at each level, smoothed or not, gapped by their labels, with the
labels' places: label stations automatic, by hand or none), 5002 planBands (elevation bands, slope bands, cut and fill,
triangle outlines, in drawing order), 5003 solidParts (the mesh, grid, columns, layer cake and skirt faces grouped by
slot, the 3D contour lines and the mesh's raise; `none` when the cut and fill has no area), 5004 stripeParts (the
border's rings and stripes), 5005 figureNumbers (areas, volumes, cut and fill), 5006 contourLevelLines (the Rhino file's
curves). rust/src/site_model_parts.rs is the port; terrain_chain.rs's nearest_on and edge_loops are now crate-visible
for it. Output slots: elevation band b is 100 + b, slope band b 200 + b, terrain 300, skirt 301.

Checks: `siteModelPartsWasm.check.ts`: 200 cases over flat, steep, holes, rolling, one point, empty and random
surfaces, with NaN levels, borders, every label mode, smoothing, faint, and every 3D style. Each case compares the
TypeScript body, main's transcribed code (`siteModelPartsMain.ref.ts`, check-only) and the module through wasm.strict:
equal to the bit. 195 answered by the module, 5 handed to the TypeScript (the one-point and empty cases). All 53 site
checks pass. Node cannot run siteModel.ts itself (it needs i18n in the browser), so the editor's wiring is checked by
the typecheck and by these lists.

Timing, a 200 by 200 terrain (40,401 points, 80,000 triangles), best of three warm, Node, TypeScript against module:
contourPlan 94.5 ms against 31.7; planBands (elevation, slope, cut and fill, both surfaces) 442.2 against 244.1;
solidParts (grid with contours) 87.8 against 39.1; stripeParts 72.3 against 9.3; figureNumbers 52.3 against 44.6;
contourLevelLines 36.0 against 16.4. Whole redraw: 2,363 ms TypeScript against 861 ms module.

Weak points: figureNumbers is nearly the same (52 against 45 ms). Its cost is the crossing: two surfaces of 40,000 points
and 80,000 triangles each go into the module, and cut and fill's 65,536 ground reads are small arithmetic. Not moved
further; the fix is to hold the surfaces in the module the way held_ground does.


### Studies: the wind rose's geometry (site module 31, op 3101, studykinds, 2026-12-20)
The rose's maths moved from `kinds/windRose.ts` to `site/src/studies/windRose.ts`: the shares as percentages and their strong parts, the nice scale and its rings, the gap where the labels go, the prevailing direction, and each petal's light polygon and dark sector. `roseGeometry` is one module call a frame (`site/rust/src/wind_rose.rs`); `roseGeometryTs` is the body it answers to the bit, and `decodeRose` reads the answer. Labels, pens, the arrow and the words stay in the editor's kind. Check: `site/src/studies/windRoseWasm.check.ts`, 2,156 comparisons against main's build geometry frozen in `windRoseMain.ref.ts` (the five example tables, 400 seeded roses with zero and non-finite values, ten degenerate cases: no directions, every share zero, a NaN share, a short and a NaN strong list, a zero radius, a negative share, fifty directions, one direction, and the ring cap, which throws a RangeError in both bodies), with the module in use (430 answers also asked of wasm.strict) and with it off; 0 failures. Timing (120 default frames, best of 2, both modules loaded): 0.069 ms a frame before (8 ms per 120), 0.072 after (9 ms). No gain: the frame was already small, and the module call copies its numbers in and out. Weak point: the petals' points cross as one flat array per frame, decoded into objects in TypeScript.

### Studies: the climate chart's frame (site module 32, op 3201, studykinds, 2026-12-20)
The climate chart's scales (`tempScale`, `rainScale`), its summary (`summaryOf`), and the points and bar heights of its twelve months moved from `kinds/climateChart.ts` to `site/src/studies/climateChart.ts`. `climateFrame` is one module call a frame (`site/rust/src/climate_chart.rs`); `climateFrameTs` is the body it answers to the bit, and `decodeClimate` reads the answer. Series that are not twelve months, and a sunshine list of the wrong length, are handed back to TypeScript. The axes, legend, labels, pens and words stay in the editor's kind, and the rain ticks' heights come from `rainTicksOf` (TypeScript: eight numbers). Check: `site/src/studies/climateChartWasm.check.ts`, 1,711 comparisons against main's geometry frozen in `climateChartMain.ref.ts` (the seven example places at three widths with and without sunshine, 300 seeded years with zero, negative and non-finite figures and 5, 12 or 13 months, and ten degenerate cases: no months, all-zero rain, a NaN high, equal lows, a missing or short sunshine list, a very wet year, negative figures, zero size), module in use (301 strict answers) and off; 0 failures. Timing (120 default frames, best of 2): 0.050 ms a frame before (6 ms per 120), 0.066 after (8 ms). A slowdown: the frame's arrays cross the boundary (six input arrays, one output) and the decoder builds the points, for a frame that is already small. Weak point: every frame copies its six input arrays in and decodes the points out.

### Studies: the ground block's frame (site module 33, op 3301, studykinds, 2026-12-20)
The block's own frame moved from `kinds/groundBlock.ts` to `site/src/studies/groundBlock.ts`: each layer's drawn thickness (`drawnThicknesses`, the editor keeps its layer-taking wrapper), the gap when the layers are pulled apart, each layer's top and bottom, the isometric scale and shift, every layer's right, left and top faces' corners on paper, and its label anchor. `blockFrame` is one module call a frame (`site/rust/src/ground_block.rs`); `blockFrameTs` is the body it answers to the bit, and `decodeBlock` reads the answer. A block with no layers is handed back. The grass, the materials' fills and hatching (`drawLayer`), the labels, the dimensions and the words stay in the editor's kind; `labelCentres` stays in `soilProfile.ts`. Check: `site/src/studies/groundBlockWasm.check.ts`, 2,036 comparisons against main's frame frozen in `groundBlockMain.ref.ts` (400 seeded stacks of one to nine layers with zero and non-finite figures, and seven degenerate cases: no layers, one layer, a zero-width block, no thickness, zero size, equal layers pulled fully apart), module in use (406 strict answers) and off; 0 failures. The older `groundBlockWasm.check.ts` (grass blades) and the 18 studies checks still pass. Timing (120 default frames, best of 2): 0.807 ms a frame before (97 ms per 120), 0.845 after (101 ms). No gain: most of the frame is `drawLayer`'s hatching and the grass, which are not in this module; the corners were a small share. Weak point: `drawLayer` (site ground.ts) is the cost to port next.

### Studies: the soil texture triangle's geometry (site module 34, op 3401, studykinds, 2026-12-20)
The triangle's own geometry moved from `kinds/soilTriangle.ts` to `site/src/studies/soilTriangle.ts`: the twelve USDA classes' outlines, centres and chord widths (`CLASSES`, `centroidOf`, `chordWidth`), the grid's segments and tick marks, and the samples' points, with the texture rules (`classOf`), the shares and `parseMore` alongside. `soilFrame` is one module call a frame (`site/rust/src/soil_triangle.rs`); `soilFrameTs` is the body it answers to the bit, and `decodeSoil` reads the answer. The labels, the colours (`mixColour`), the legend and the words stay in the editor's kind. Check: `site/src/studies/soilTriangleWasm.check.ts`, 1,532 comparisons against main's geometry frozen in `soilTriangleMain.ref.ts` (300 seeded sample lists of up to twelve soils with zero and non-finite figures and steps of 5, 10 and 20, and six degenerate cases: no samples, a zero base, a NaN sample, a zero tick, a step of 100, the three corners), module in use (306 strict answers) and off; 0 failures. `soilTriangle.check.ts` and the 18 studies checks pass. Timing (120 default frames, best of 2): 0.117 ms a frame before (14 ms per 120), 0.124 after (15 ms). No gain: the frame is small and the labels (`textWidth`, `placeGroup`) are most of what remains in TypeScript.

### Studies: the sun section's beams (site module 39, op 3901, studykinds, 2026-12-20)
The beam maths of the Sun Section moved from `kinds/sunSection.ts` to `site/src/studies/sunSection.ts`: the room in section (`Section`, `sectionOf`), the sunlit patch through the window at a profile angle (`beamOf`), the share the overhang shades (`shadeOf`) and where a blocked ray stops on the building (`blockedStop`). `sunFrame` answers every day's beam and stop of a diagram in one module call (`site/rust/src/sun_section.rs`); `sunFrameTs` is the body it answers to the bit, and `decodeSun` reads the answer. The sun's positions (`sunSky`, astro), the profile angle, the layout, the legend, the labels and their placement stay in the editor's kind. Check: `site/src/studies/sunSectionWasm.check.ts`, 5,929 comparisons against main's `beamOf`, `shadeOf` and `blockedStop` frozen in `sunSectionMain.ref.ts` (305 seeded rooms of up to six days with null and NaN angles from -10 to 100 degrees, and degenerate rooms: no overhang, a head at the sill, a zero depth, the horizon and the zenith, no days), module in use (304 strict answers) and off; 0 failures. `kinds/sunSection.check.ts` and the 18 studies checks pass; tsc, packages and rust checks pass. Timing (three days, 1,200 frames, best of 3): main 0.0028 ms, TypeScript 0.0029, module 0.0027. Level: the frame is a few dozen multiplications, and sunSky's astro is the cost of the diagram.

### Studies: the ground section's frame (site module 38, op 3801, studykinds, 2026-12-20)
The section's own geometry moved from `kinds/groundSection.ts` to `site/src/studies/groundSection.ts`: the water table's sixty-point line and its mark, the tree beside the building (its trunk, crown and roots), the building's outline, its foundation blocks and toe, the horizontal scale bar and the depth scale's ticks. `sectionFrame` is one module call a frame (`site/rust/src/section_frame.rs`, which takes the surface from the same sines and hash as `surfaceAt`: `unit` is now shared from `ground_study.rs`); `sectionFrameTs` is the body it answers to the bit, and `decodeSection` reads the answer. The strata's boundaries stay in `boundaryMetres` (module 27, op 2704), the layers' names and label anchors, the labels, pens, fills and words stay in the editor's kind. Check: `site/src/studies/groundSectionWasm.check.ts`, 1,552 comparisons against main's geometry frozen in `groundSectionMain.ref.ts` (300 seeded sections of 2 to 200 m with the four foundation kinds, water tables with and without a line, trees wanted or not, and degenerate cases: zero width, no or NaN relief, a water table at or below the base or below the section, equal base and surface, the tree's width limits), module in use (310 strict answers) and off; 0 failures. `kinds/groundSection.check.ts` and the 18 studies checks pass; tsc, packages and rust checks pass. Timing (120 frames, best of 3), ms a frame: main 0.006, TypeScript 0.006, module 0.008. No gain: the frame is a few dozen numbers, and the call copies its input and output. Weak point: the decoder builds the points in TypeScript.

### Studies: the Moon Path's sky mapping (site module 37, op 3701, studykinds, 2026-12-20)
The Moon Path's dome mapping moved from `kinds/moonPath.ts` to `site/src/studies/moonPath.ts`: each altitude and azimuth on the place's stereographic dome as its point on the drawing (`radial`, then the compass turn). `planeOf` maps a whole list of points in one call (`site/rust/src/moon_dome.rs`); `domePlanarTs` is the body it answers to the bit. The kind gathers every track point it draws (the night's runs and transit, the month's or the year's nights, the sun's track) into one list and maps them together; the points keep their identity, so `pos` finds each one, and a point not in the list is mapped in TypeScript as before. The moon's and sun's tracks (moonTrack, module 26), the hour marks' placement and the words, the rise and set marks and the legend stay in the kind; the hour marks' three sky samples a shown hour still go through the TypeScript mapping (a call each would cost more than the arithmetic). Check: `site/src/studies/moonPathWasm.check.ts`, 1,515 comparisons against main's mapping frozen in `moonPathMain.ref.ts` (300 seeded lists of up to 40 points at altitudes from -120 to 200 degrees, radii from zero to 300, norths from -180 to 180, with non-finite figures; and the degenerate cases: the zenith, the horizon, below it, NaN and infinite figures, an empty list, a NaN radius), module in use (297 strict answers) and off; 0 failures. `kinds/moonPath.check.ts` and the 18 studies checks pass; tsc, packages and rust checks pass. Timing (300 points, 120 frames, best of 3): main 0.012 ms, TypeScript 0.012 ms, module 0.015 ms a frame. No gain: the mapping is a few numbers, and the call copies its list in and out. The frame's cost is in moonTrack's astro (module 26) and the drawing.

### Studies: the moon phase calendar's cells (site module 36, ops 3601 to 3603, studykinds, 2026-12-20)
The calendar's cell rectangles, disc centres and radii, and the positions of the words and rings moved from `kinds/moonPhases.ts` to `site/src/studies/moonPhases.ts`, one op per layout: `gridCells` (3601, the month grid: each day's cell, disc and the top of its words' stack), `stripCells` (3602, the one-row strip) and `yearCells` (3603, the year's twelve rows with each row's height). The module code is `site/rust/src/moon_calendar.rs`; each `...Ts` body is what it answers to the bit. `gridDisc` and `monthGrid` moved with them and are re-exported. The phases (astro's `phaseEvents`, `moonPhaseMany`, `apsides`), the words, the rings' pens, the labels and the notes stay in the editor's kind. Check: `site/src/studies/moonPhasesWasm.check.ts`, 882 comparisons against main's geometry frozen in `moonPhasesMain.ref.ts` (every month of 2024 to 2027 at seeded sizes, 80 strips of 28 to 31 days, 80 years with labels on and off, and sizes of zero and one), module in use (48 strict answers) and off; 0 failures. `kinds/moonPhases.check.ts` and the 18 studies checks pass; tsc, packages and rust checks pass. Timing (120 frames, best of 3, the module loaded), ms a frame, main ref / TypeScript / module: month grid 0.013 / 0.008 / 0.006; strip 0.004 / 0.004 / 0.008; year 0.008 / 0.007 / 0.014. No gain: the frames are microseconds, and a call copies its numbers out. Weak point: the strip and the year are slower on the module than their TypeScript at this size, for the copy.

### Studies: the daylight frame (site module 35, op 3501, studykinds, 2026-12-20)
The daylight chart's and ring's geometry moved from `kinds/daylight.ts` to `site/src/studies/daylight.ts`: each sampled day's windows of sun above each altitude, the band outlines in the chart's or the ring's form, the chart's noon, sunrise and sunset lines, and the year's day lengths with the longest and shortest. `daylightFrame` is one module call a frame (`site/rust/src/daylight_frame.rs`); `daylightFrameTs` is the body it answers to the bit, and `decodeDaylight` reads the answer. The sun's crossings still come from `sunRows` (astro and site's daylight, unchanged); the axes, pens, labels, markers and the notes' words stay in the editor's kind, which still makes its own ring points for the month lines and markers through `ringPoint`, `ringRadius` and `ringAngle`. Check: `site/src/studies/daylightWasm.check.ts`, 1,552 comparisons against main's geometry frozen in `daylightMain.ref.ts` (300 seeded years of 365 or 366 days with one or four altitudes, the chart and the ring, zero and non-finite figures, rise after set, summer-time shifts, and degenerate cases: the sun up or down all year, a NaN noon, a zero size, equal rise and set), module in use (310 strict answers) and off; 0 failures. `kinds/daylight.check.ts` and the 18 studies checks pass; tsc, packages and rust checks pass. Timing (120 frames of 2026 at 60.1 N, best of 3, both modules loaded): chart main 0.085 ms a frame before, module 0.068 after; ring 0.112 before, 0.094 after. `sunRows` (astro and site's daylight, not changed here) is the larger share of a frame; it was not timed separately. Weak point: the frame's sun rows cross as one flat array per frame, and the bands cross back as points decoded into objects.
