/**
 * Load an existing legacy-format `.skp` file and rebuild it as a new,
 * independent `SkpBuilder`.
 *
 * Ported from Python's `openskp.edit` (`packages/python/src/openskp/edit.py`).
 * `create.ts` only ever builds a brand-new file starting from the empty
 * classic v17 document built in code by `blank-document.ts` (see `create.ts`'s
 * docstring) - there is no way to append to or patch an arbitrary existing
 * file's bytes in place, because real SketchUp itself doesn't do that either:
 * it fully re-serializes the whole document on every save, so there is no
 * stable "original bytes + appended bytes" structure to target for a file this
 * project didn't create.
 *
 * This module takes the other viable approach instead: fully parse the
 * existing file with this package's own reader (`legacy.ts`/`index.ts`,
 * already comprehensive), then *replay* everything it understood back
 * through the writer's own public API (materials, layers, every component
 * definition, every face/instance, construction points and lines) to produce
 * a brand-new file - not a
 * byte-patched copy of the original, but a freshly-built one with
 * equivalent content, to which the caller can add more geometry before
 * saving.
 *
 * **Adding more geometry after the fact.** The returned builder can take
 * more addFace/addCircle/addInstance/etc. calls, and every material/layer
 * the source had is already reachable via `builder.materialsByName`/
 * `builder.layersByName` (no separate lookup needed - `openExisting` also
 * returns a `definitions` map from each component definition's name to
 * its builder, for placing more instances of something the source already
 * defined). What the returned builder can no longer do is register a
 * genuinely NEW material, layer, or component definition/group -
 * `create.ts`'s own file-format ordering requirement (materials/layers/
 * definitions must all be finalized before any geometry is written) is
 * already satisfied by the time replay finishes writing the source's own
 * root-level geometry (which happens for any source file with root-level
 * content - in practice, almost always), so addMaterial/addLayer/
 * addComponentDefinition/addGroup all throw on the returned builder.
 * Build anything new into a separate `create()` call instead.
 *
 * **Scope and known fidelity gaps** (this reads long because every gap
 * here is a genuine, deliberately-scoped limitation, not an oversight -
 * see each module's own docstring for why, exactly mirroring Python's
 * own module docstring's disclosure):
 *
 * - Only a **legacy-format** (SketchUp 3 to 2020) source file is
 *   accepted - `create.ts` never writes any other format, so a modern
 *   VFF (2021+) source can't be faithfully round-tripped through it.
 * - Per-edge hidden/soft/smooth flags are applied per-FACE, not per-edge
 *   (an "any edge in this boundary has the flag" approximation) -
 *   addFace can only set these uniformly for every edge it newly
 *   declares in one call, the same limitation any user of that API has.
 * - A positioned texture is replayed via 3 sample-point correspondences
 *   fitted to an affine map (see addFace's own frontUv/backUv) - exact
 *   at those 3 points, but a genuinely projective (4-pin/distorted)
 *   source mapping won't interpolate identically between them. A
 *   *projected* (draped) texture has no equivalent at all and falls back
 *   to the default projection.
 * - A colorized (tinted) material variant is replayed as its plain
 *   source texture, losing the tint. A material's real-world texture
 *   tile size *is* preserved, via an explicit frontUv/backUv pin
 *   computed from it on every replayed textured face (not left to
 *   addTextureMaterial's own default projection).
 * - Per-face material/layer painting: only a face's front/back
 *   *material* is replayed - this package's reader doesn't expose a
 *   per-face layer assignment at all (only instances carry an explicit
 *   layer).
 * - Section planes, text entities, and dimensions aren't carried over on
 *   replay (only faces, instances, groups, and replayable construction guides are).
 * - A circle/arc/polyline's original CArcCurve/CCurve grouping is lost -
 *   this package's reader doesn't preserve that grouping in its public
 *   Face/Edge model, so a round-tripped circle becomes an ordinary
 *   straight-edged face.
 * - Standalone per-edge custom attribute dictionaries aren't replayed -
 *   `create.ts` builds edges implicitly via polygon `addFace` calls rather
 *   than standalone `addEdge` records. Custom attribute dictionaries on the
 *   model, component definitions, instances, groups, faces, materials, and
 *   layers are preserved with their typed values.
 */
import { BinaryInput } from './binary-input';
import { SkpBuilder, ComponentDefinitionBuilder } from './create';
/**
 * Parse `source` (a legacy-format `.skp` file - either a filesystem path,
 * Node.js only, or an already-loaded `Uint8Array` or `ArrayBuffer`, which
 * works in the browser too) and rebuild it as a new `SkpBuilder`, replaying materials,
 * layers, every component definition, and all root-level geometry/
 * instances.
 *
 * Returns `{ builder, warnings, definitions }`:
 *
 * - `builder` is ready for more addFace/addCircle/addInstance/etc. calls
 *   before `builder.toBytes()`/`builder.save()`. Every material and layer
 *   the source file had is already reachable via `builder.materialsByName`/
 *   `builder.layersByName` - reuse one as e.g. `addFace(points, {material:
 *   builder.materialsByName.get('Walnut')})`. A file-format ordering
 *   requirement this writer has always had (materials/layers/definitions
 *   must be finalized before any geometry is written) means a genuinely
 *   NEW material/layer/definition/group can no longer be added to
 *   `builder` at this point, since replaying the source's own root-level
 *   geometry already finalized all of those sections - build anything new
 *   into a SEPARATE `create()` builder instead.
 * - `warnings` lists anything from the source file that couldn't be
 *   faithfully reproduced (see this module's own docstring for the exact,
 *   deliberately-scoped gaps this draws from).
 * - `definitions` maps each replayed component definition's own name to
 *   its (already-closed) `ComponentDefinitionBuilder`, so the caller can
 *   place additional instances of something the source file already
 *   defined via `builder.addInstance(definitions.get('Wheel')!, {
 *   translation: ... })`. If two source definitions share a name, the
 *   later one wins - real SketchUp allows duplicate component names, this
 *   package's writer doesn't need them to be unique, only this
 *   convenience lookup does.
 *
 * @throws SkpWriteError if `source` isn't a legacy-format file.
 */
export declare function openExisting(source: string | BinaryInput): {
    builder: SkpBuilder;
    warnings: string[];
    definitions: Map<string, ComponentDefinitionBuilder>;
};
