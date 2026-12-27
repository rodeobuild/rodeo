import * as flatbuffers from 'flatbuffers';
export declare class Sample {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): Sample;
    item(): number;
    material(): number;
    representation(): number;
    localTransform(): number;
    static sizeOf(): number;
    static createSample(builder: flatbuffers.Builder, item: number, material: number, representation: number, local_transform: number): flatbuffers.Offset;
}
