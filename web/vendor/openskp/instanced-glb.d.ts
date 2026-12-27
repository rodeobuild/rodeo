import type { InstancedScene } from './instanced';
import type { ImageCodec } from './glb-textures';
import type { LogLevel } from './observability';
/** Options for {@link toInstancedGLB}. */
export interface InstancedGlbOptions {
    /** Embed the scene's texture images in the GLB and point each textured
     * material's `baseColorTexture` at them. Off by default, matching
     * {@link toGLB}: photographic textures can multiply the file size, and
     * the geometry alone is what most callers are after. */
    textures?: boolean;
    /** Optional synchronous codec (`decode` / `encode`, e.g. `jpeg-js`) used to
     * bake colorized JPEG textures when `textures: true` (PNG textures are baked
     * natively via `fflate`). Without it, colorized JPEGs keep their source bytes
     * and tinted material factor with one warning. */
    imageCodec?: ImageCodec;
    /** Optional log hook receiving warnings (e.g. when a non-PNG/JPEG texture
     * kept via `originalTextures: true` is omitted from the GLB). */
    onLog?: (level: LogLevel, message: string) => void;
    /** Include hidden component/group placements (`InstancedNode.hidden === true`)
     * and everything below them. Off by default, matching {@link toGLB}: hidden
     * nodes and any meshes, materials, or textures used only by them are omitted. */
    includeHidden?: boolean;
}
/** Wrap glTF JSON and a binary buffer into a GLB container. Shared by
 * {@link toInstancedGLB} and index.ts's `toGLB`. */
export declare function createGlb(json: any, binaryBuffer: Uint8Array): Uint8Array;
/**
 * Export an {@link InstancedScene} to GLB (binary glTF 2.0), PRESERVING
 * instancing: each mesh resource is written to the binary buffer exactly
 * once, and every placement is a glTF node whose `mesh` points at it.
 *
 * This is what {@link toGLB} cannot do from a baked {@link SkpScene}, whose
 * primitives already have the world transform folded into their vertex
 * data - there is nothing left to share. Here, a component placed 1,000
 * times contributes one copy of its vertex/index buffers plus 1,000 node
 * transforms.
 *
 * A definition that resolves to several materials becomes ONE glTF mesh
 * with several primitives (the normal glTF representation), not several
 * nodes.
 *
 * {@link toGLB} is untouched and still produces exactly what it always has.
 *
 * @param scene - The result of {@link buildInstancedScene}
 * @param options - See {@link InstancedGlbOptions}
 * @returns GLB file as Uint8Array
 */
export declare function toInstancedGLB(scene: InstancedScene, options?: InstancedGlbOptions): Uint8Array;
