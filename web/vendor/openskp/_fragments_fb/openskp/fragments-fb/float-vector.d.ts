import * as flatbuffers from 'flatbuffers';
export declare class FloatVector {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): FloatVector;
    x(): number;
    y(): number;
    z(): number;
    static sizeOf(): number;
    static createFloatVector(builder: flatbuffers.Builder, x: number, y: number, z: number): flatbuffers.Offset;
}
