import { SkpScene } from './model';
/**
 * Serialize a baked SkpScene into ASCII STL text format.
 *
 * @param scene The result of SkpFile.buildScene()
 * @param scale Optional scale factor (e.g. 1000.0 for mm)
 * @returns The formatted ASCII STL string.
 */
export declare function toSTLAscii(scene: SkpScene, scale?: number): string;
/**
 * Serialize a baked SkpScene into Little-Endian Binary STL format.
 *
 * @param scene The result of SkpFile.buildScene()
 * @param scale Optional scale factor (e.g. 1000.0 for mm)
 * @returns Packed Little-Endian Uint8Array.
 */
export declare function toSTLBinary(scene: SkpScene, scale?: number): Uint8Array;
/**
 * Export a baked SkpScene directly to an STL file.
 * Node.js environment only.
 *
 * @param scene The result of SkpFile.buildScene()
 * @param outputPath Destination file path (.stl)
 * @param options Export options (binary format flag, scale multiplier)
 */
export declare function exportSTL(scene: SkpScene, outputPath: string, options?: {
    binary?: boolean;
    scale?: number;
}): void;
