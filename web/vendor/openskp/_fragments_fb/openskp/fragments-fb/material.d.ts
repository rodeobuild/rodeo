import * as flatbuffers from 'flatbuffers';
import { RenderedFaces } from '../../openskp/fragments-fb/rendered-faces.js';
import { Stroke } from '../../openskp/fragments-fb/stroke.js';
export declare class Material {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): Material;
    r(): number;
    g(): number;
    b(): number;
    a(): number;
    renderedFaces(): RenderedFaces;
    stroke(): Stroke;
    static sizeOf(): number;
    static createMaterial(builder: flatbuffers.Builder, r: number, g: number, b: number, a: number, rendered_faces: RenderedFaces, stroke: Stroke): flatbuffers.Offset;
}
