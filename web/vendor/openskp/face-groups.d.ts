import type { GeometryBuilder } from './geometry';
import { type LogLevel, type ParseOptions } from './observability';
import type { Material, SceneTexture, Texture } from './model';
/**
 * One group of faces sharing a single resolved (colour, doubleSided,
 * texture) identity, still in DEFINITION-LOCAL space (inches, SketchUp
 * Z-up) - i.e. exactly what the baked scene builder assembles just before
 * it applies an instance's world matrix.
 *
 * Shared by the baked path (`buildSceneFromParsed`, which then transforms
 * these into world space) and the instanced path
 * (`buildInstancedSceneFromParsed`, which keeps them local and puts the
 * transform on the node instead). Keeping one implementation is what makes
 * the two paths agree on triangulation, UV seams, normals and front/back
 * handling by construction rather than by parallel maintenance.
 */
export interface LocalFaceGroup {
    color: {
        r: number;
        g: number;
        b: number;
    };
    /** The resolved material's opacity: `1.0` fully opaque, `0.0` fully
     * invisible. Carried through so the exported glTF material can declare a
     * real alpha instead of always claiming fully opaque. */
    transparency: number;
    doubleSided: boolean;
    /** True for the back copies of faces with no paint on either side. */
    unpaintedBack: boolean;
    colorized: boolean;
    colorizeType: number;
    avgRgb?: [number, number, number] | null;
    materialName?: string;
    /** Local-space vertex positions, inches, SketchUp Z-up. */
    localVerts: [number, number, number][];
    localUvs: [number, number][];
    /** Un-normalised summed face normals per vertex, local space. A corner
     * on a smoothed surface carries that surface's averaged normal instead
     * (see {@link smoothCornerNormals}). */
    normalsAccum: number[][];
    localFaces: number[][];
    backTriangles: number[];
    localVMap: Map<string, number>;
    textureIndex: number | null;
}
/** Everything the grouping needs from its caller that isn't the builder
 * itself: how a material id resolves, how a texture maps to a scene
 * texture index, and the colour to fall back to for an unpainted face. */
export interface FaceGroupContext {
    resolveMaterial: (matId: number | null | undefined) => Material | undefined;
    textureIndexFor: (tex: Texture | null | undefined, materialName?: string) => number | null;
    /** Painted-instance material inherited from the enclosing instance, if any. */
    inheritedMaterial?: Material;
    /** Colour an unpainted face front side falls back to when nothing is
     * inherited (the model's front face colour, or the effective layer's
     * colour). */
    fallbackLayerColor: {
        r: number;
        g: number;
        b: number;
    };
    /** Colour an unpainted face back side falls back to when nothing is
     * inherited (the model's back face colour). Defaults to
     * {@link fallbackLayerColor}. */
    fallbackBackColor?: {
        r: number;
        g: number;
        b: number;
    };
    /** Per-face tag colour resolver used in `unpaintedFaces: 'tag'` mode (#697). */
    faceTagColor?: (layerId: number | null | undefined) => {
        r: number;
        g: number;
        b: number;
    } | null;
    /** Identifies the definition in a triangulation failure. */
    definitionId: number | string;
    /** Also emit faces carrying SketchUp's "Hide" flag (see
     * {@link SceneOptions.includeHidden}). Off by default. */
    includeHidden?: boolean;
    /** Emit each face once with its front material (see
     * {@link SceneOptions.frontSideOnly}). */
    frontSideOnly?: boolean;
}
export type UnpaintedFacesMode = 'style' | 'tag';
export declare function unpaintedStyleColors(faceColors: [[number, number, number], [number, number, number]] | null | undefined, unpaintedFaces?: string): [{
    r: number;
    g: number;
    b: number;
}, {
    r: number;
    g: number;
    b: number;
}] | null;
/**
 * Group a definition's faces by resolved material identity, in local space.
 *
 * A face whose front and back resolve to the same material, or are both
 * unpainted with the same colour, is emitted once with `doubleSided` set;
 * a face whose sides differ is emitted as two single-sided triangle sets
 * (one normal-wound front, one reverse-wound back) so each side keeps its
 * own material and colour - unless `ctx.frontSideOnly`, which always takes
 * the first branch with the front material.
 *
 * Vertices on a surface SketchUp smooths take that surface's normal, so
 * curved geometry shades smoothly instead of faceted.
 */
export declare function buildLocalFaceGroups(builder: GeometryBuilder, ctx: FaceGroupContext): Map<string, LocalFaceGroup>;
export declare function describeImageFormat(data: Uint8Array, filename?: string): string;
export declare function originalImageMime(data: Uint8Array): string | null;
export declare function warnSkippedTexture(options: ParseOptions | undefined, warned: Set<string>, materialName: string | undefined, tex: Texture, data: Uint8Array): void;
/**
 * Returns a per-face `textureIndexFor` closure that deduplicates `textures` by
 * full byte content, checking `Uint8Array` object identity first so repeated
 * lookups for the same material stay O(1).
 */
export declare function createTextureIndexFor(textures: SceneTexture[], options: (ParseOptions & {
    originalTextures?: boolean;
}) | undefined): (tex: Texture | null | undefined, materialName?: string) => number | null;
/**
 * Assigns a deterministic per-run integer ID to each distinct `Uint8Array`
 * byte sequence (identity fast path + full-byte comparison) without side
 * effects on `scene.textures`.
 */
export declare function createByteContentKeyer(): (data: Uint8Array) => number;
/**
 * Prepares `textures` and `materials` for GLB serialization without mutating
 * the input scene: strips all `baseColorTexture` references when `embed` is
 * off, omits any non-PNG/JPEG texture (such as TIFF or BMP kept via
 * `originalTextures: true`) when `embed` is on with remapped indices and one
 * warning per skipped image, converts untextured `baseColorFactor` RGB
 * components from sRGB to linear light (alpha unchanged), and sets
 * non-colorized embedded-texture materials' `baseColorFactor` to
 * `[1, 1, 1, alpha]` so the texture is not darkened by its average colour.
 */
export declare function filterGltfTextures(rawTextures: SceneTexture[], rawMaterials: unknown[], embed: boolean, onLog?: (level: LogLevel, message: string) => void): {
    textures: SceneTexture[];
    materials: unknown[];
};
