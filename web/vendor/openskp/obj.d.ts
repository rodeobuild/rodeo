import { SkpScene } from './model';
/**
 * Serialize a baked SkpScene's materials into Wavefront MTL text format.
 * Names are case-sensitive. Collisions gain _<1-based material index>
 * and, when needed, an additional _<n> suffix. Other names stay unchanged.
 *
 * @param scene The result of SkpFile.buildScene()
 * @returns The formatted MTL text string.
 */
export declare function toMTL(scene: SkpScene): string;
/**
 * Serialize a baked SkpScene into Wavefront OBJ text format.
 * Names are case-sensitive. Collisions gain _<1-based material index>
 * and, when needed, an additional _<n> suffix. Other names stay unchanged.
 *
 * @param scene The result of SkpFile.buildScene()
 * @param mtlFilename Optional companion .mtl filename to reference.
 * @returns The formatted OBJ text string.
 */
export declare function toOBJ(scene: SkpScene, mtlFilename?: string): string;
/**
 * Export a baked SkpScene directly to a Wavefront OBJ file and optional companion .mtl file.
 * Node.js environment only.
 *
 * @param scene The result of SkpFile.buildScene()
 * @param outputPath Destination file path (.obj)
 * @param exportMtl Whether to export companion .mtl file alongside .obj
 */
export declare function exportOBJ(scene: SkpScene, outputPath: string, exportMtl?: boolean): void;
