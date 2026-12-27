import * as flatbuffers from 'flatbuffers';
import { DoubleVector } from '../../openskp/fragments-fb/double-vector.js';
import { FloatVector } from '../../openskp/fragments-fb/float-vector.js';
export declare class Transform {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): Transform;
    position(obj?: DoubleVector): DoubleVector | null;
    xDirection(obj?: FloatVector): FloatVector | null;
    yDirection(obj?: FloatVector): FloatVector | null;
    static sizeOf(): number;
    static createTransform(builder: flatbuffers.Builder, position_x: number, position_y: number, position_z: number, x_direction_x: number, x_direction_y: number, x_direction_z: number, y_direction_x: number, y_direction_y: number, y_direction_z: number): flatbuffers.Offset;
}
