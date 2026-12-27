import { GlbPrimitive, MeshMetadata, SkpScene } from './model';
/**
 * Filter deciding whether a baked primitive is written.
 * `meshMetadata` is `scene.meshIndex[primitive.geomName]`.
 */
export type PrimitiveFilter = (primitive: GlbPrimitive, meshMetadata: MeshMetadata | undefined) => boolean;
/** A COLLADA 1.4.1 document and the texture files it references. */
export interface DaeDocument {
    /** The document text (UTF-8 when written). */
    xml: string;
    /** Relative path (as referenced from the document) -> raw image bytes. */
    textures: Record<string, Uint8Array>;
    /** Triangles written. */
    triangleCount: number;
    /** `[[minX, minY, minZ], [maxX, maxY, maxZ]]` in Z-up metres, or `null` when empty. */
    bounds: [[number, number, number], [number, number, number]] | null;
}
/** Options for {@link toDAE} and {@link exportDAE}. */
export interface DaeOptions {
    /** Directory relative to the document where textures are referenced (default `'textures'`). */
    textureDir?: string;
    /** Optional filter deciding which baked primitives are written. */
    include?: PrimitiveFilter;
    /** Name of the document's visual scene (default `'SketchUp model'`). */
    name?: string;
}
/** Escape text content for XML 1.0, stripping forbidden C0 control characters. */
export declare function _xmlText(value: unknown): string;
/** Escape attribute value for XML 1.0, stripping forbidden C0 control characters. */
export declare function _xmlAttr(value: unknown): string;
/** Sanitize a COLLADA `name` attribute to a valid XML Schema 1.0 `xs:NCName`. */
export declare function _ncname(value: unknown, fallback?: string): string;
/**
 * Build a COLLADA 1.4.1 document for a baked scene: one `<geometry>` per
 * material, Z-up, in metres, with per-vertex normals and texture coordinates.
 */
export declare function toDAE(scene: SkpScene, options?: DaeOptions): DaeDocument;
/**
 * Write a baked scene to a COLLADA `.dae` file and its companion textures
 * (Node.js environment only).
 */
export declare function exportDAE(scene: SkpScene, outputPath: string, options?: Omit<DaeOptions, 'name'>): DaeDocument;
