import * as flatbuffers from 'flatbuffers';
export declare class DoubleVector {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): DoubleVector;
    x(): number;
    y(): number;
    z(): number;
    static sizeOf(): number;
    static createDoubleVector(builder: flatbuffers.Builder, x: number, y: number, z: number): flatbuffers.Offset;
}
