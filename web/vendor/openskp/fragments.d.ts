import { BinaryInput } from './binary-input';
import type { InstancedScene, LocalPrimitive } from './instanced';
import { type ParseOptions } from './observability';
/** Options for {@link toFragments}. */
export interface FragmentExportOptions {
    /** Model GUID / identifier. Default: "00000000-0000-0000-0000-000000000000". */
    modelId?: string;
    /** If true, returns raw uncompressed FlatBuffers buffer instead of zlib-deflated. Default: false. */
    raw?: boolean;
    /** Whether to set materials to double-sided. Default: false. */
    doubleSided?: boolean;
    /** Include nodes with `hidden === true` and their subtrees. Default: false. */
    includeHidden?: boolean;
}
export interface TrsDecomposition {
    position: [number, number, number];
    xDir: [number, number, number];
    yDir: [number, number, number];
    scale: [number, number, number];
    mirrored: boolean;
}
/**
 * Decompose a column-major 4x4 instance transform into
 * (position, x_direction, y_direction, scale, mirrored).
 *
 * x_direction/y_direction are normalized unit vectors - everything Fragments'
 * Transform struct can hold. Scale (all positive magnitudes) and mirrored
 * (whether the frame is left-handed) cannot be held in Transform; they are
 * baked into geometry variants via bakePrimitive.
 */
export declare function decomposeTrs(m: number[]): TrsDecomposition;
export interface BakedGeometry {
    points: [number, number, number][];
    triangles: [number, number, number][];
}
/**
 * Apply an instance's scale/mirror directly to a copy of its resource's
 * LOCAL points and triangle winding, so the resulting geometry is correct
 * when placed by a purely rigid Transform.
 */
export declare function bakePrimitive(prim: LocalPrimitive, scale: [number, number, number], mirrored: boolean): BakedGeometry;
/**
 * Round a (mirrored, scale) pair to a stable cache key. The mirror flag
 * folds into the X component's sign, since bakePrimitive only ever negates
 * X for a mirrored instance.
 */
export declare function scaleCacheKey(mirrored: boolean, scale: [number, number, number]): string;
/**
 * Export an {@link InstancedScene} (from {@link buildInstancedScene}) directly to
 * ThatOpen Fragments (.frag) binary format.
 *
 * Uses official FlatBuffers bindings generated from ThatOpen's index.fbs schema,
 * with TRS matrix decomposition and scale/mirror geometry baking for full visual parity.
 *
 * @param scene - The instanced scene from buildInstancedScene()
 * @param options - Fragment export options
 * @returns Binary .frag file as Uint8Array (zlib deflated or raw FlatBuffers)
 */
export declare function toFragments(scene: InstancedScene, options?: FragmentExportOptions): Uint8Array;
/**
 * Parse a real `.frag` file's bytes into an {@link InstancedScene} - the
 * mirror of {@link toFragments}. Accepts either the zlib-compressed wire
 * format (the default `toFragments`/real loader convention) or raw,
 * uncompressed FlatBuffers bytes; detected automatically the same way the
 * real `@thatopen/fragments` loader does, by attempting zlib inflation
 * first.
 *
 * Known gaps, matching Python's own read-side exactly (not independently
 * improved on here - see openskp#285): `positionMm`/`properties`/
 * `attributeDictionaries` on each node are left at their defaults, since
 * the Fragments format itself doesn't carry them separately from the
 * `Name` attribute this function does extract.
 */
export declare function fromFragments(data: BinaryInput, options?: ParseOptions): InstancedScene;
