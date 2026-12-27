import { SkpScene } from './model';
export declare const METRES_TO_INCHES = 39.37007874015748;
/**
 * Serialize a baked SkpScene into AutoCAD R2000 (AC1015) 3D ASCII DXF format.
 * Uses the AutoCAD 100% compliant template scaffold with Windows CRLF (\r\n) line endings.
 *
 * @param scene The result of SkpFile.buildScene()
 * @param scale Scale factor for vertex coordinates (default: METRES_TO_INCHES)
 * @param mode Export mode ('3dface' or 'polyface', default: 'polyface')
 * @returns Formatted ASCII DXF text string with Windows CRLF newlines.
 */
export declare function toDXF(scene: SkpScene, scale?: number, mode?: '3dface' | 'polyface'): string;
/**
 * Export a baked SkpScene directly to an AutoCAD R2000 3D DXF file.
 * Node.js environment only.
 *
 * @param scene The result of SkpFile.buildScene()
 * @param outputPath Destination file path (.dxf)
 * @param scale Scale factor for vertex coordinates (default: METRES_TO_INCHES)
 * @param mode Export mode ('3dface' or 'polyface', default: 'polyface')
 */
export declare function exportDXF(scene: SkpScene, outputPath: string, scale?: number, mode?: '3dface' | 'polyface'): void;
