import { SkpScene } from './model';
/**
 * Serialize a baked SkpScene into ASCII PLY text format.
 *
 * @param scene The result of SkpFile.buildScene()
 * @returns The formatted ASCII PLY string.
 */
export declare function toPLYAscii(scene: SkpScene): string;
/**
 * Serialize a baked SkpScene into Little-Endian Binary PLY format.
 *
 * @param scene The result of SkpFile.buildScene()
 * @returns Packed Little-Endian Uint8Array.
 */
export declare function toPLYBinary(scene: SkpScene): Uint8Array;
/**
 * Export a baked SkpScene directly to a PLY file.
 * Node.js environment only.
 *
 * @param scene The result of SkpFile.buildScene()
 * @param outputPath Destination file path (.ply)
 * @param options Export options (binary format flag)
 */
export declare function exportPLY(scene: SkpScene, outputPath: string, options?: {
    binary?: boolean;
}): void;
