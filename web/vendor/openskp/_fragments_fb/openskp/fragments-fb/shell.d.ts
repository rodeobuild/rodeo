import * as flatbuffers from 'flatbuffers';
import { BigShellHole } from '../../openskp/fragments-fb/big-shell-hole.js';
import { BigShellProfile } from '../../openskp/fragments-fb/big-shell-profile.js';
import { FloatVector } from '../../openskp/fragments-fb/float-vector.js';
import { ShellHole } from '../../openskp/fragments-fb/shell-hole.js';
import { ShellProfile } from '../../openskp/fragments-fb/shell-profile.js';
import { ShellType } from '../../openskp/fragments-fb/shell-type.js';
export declare class Shell {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): Shell;
    static getRootAsShell(bb: flatbuffers.ByteBuffer, obj?: Shell): Shell;
    static getSizePrefixedRootAsShell(bb: flatbuffers.ByteBuffer, obj?: Shell): Shell;
    profiles(index: number, obj?: ShellProfile): ShellProfile | null;
    profilesLength(): number;
    holes(index: number, obj?: ShellHole): ShellHole | null;
    holesLength(): number;
    points(index: number, obj?: FloatVector): FloatVector | null;
    pointsLength(): number;
    bigProfiles(index: number, obj?: BigShellProfile): BigShellProfile | null;
    bigProfilesLength(): number;
    bigHoles(index: number, obj?: BigShellHole): BigShellHole | null;
    bigHolesLength(): number;
    type(): ShellType;
    profilesFaceIds(index: number): number | null;
    profilesFaceIdsLength(): number;
    profilesFaceIdsArray(): Uint16Array | null;
    static startShell(builder: flatbuffers.Builder): void;
    static addProfiles(builder: flatbuffers.Builder, profilesOffset: flatbuffers.Offset): void;
    static createProfilesVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startProfilesVector(builder: flatbuffers.Builder, numElems: number): void;
    static addHoles(builder: flatbuffers.Builder, holesOffset: flatbuffers.Offset): void;
    static createHolesVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startHolesVector(builder: flatbuffers.Builder, numElems: number): void;
    static addPoints(builder: flatbuffers.Builder, pointsOffset: flatbuffers.Offset): void;
    static startPointsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addBigProfiles(builder: flatbuffers.Builder, bigProfilesOffset: flatbuffers.Offset): void;
    static createBigProfilesVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startBigProfilesVector(builder: flatbuffers.Builder, numElems: number): void;
    static addBigHoles(builder: flatbuffers.Builder, bigHolesOffset: flatbuffers.Offset): void;
    static createBigHolesVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startBigHolesVector(builder: flatbuffers.Builder, numElems: number): void;
    static addType(builder: flatbuffers.Builder, type: ShellType): void;
    static addProfilesFaceIds(builder: flatbuffers.Builder, profilesFaceIdsOffset: flatbuffers.Offset): void;
    static createProfilesFaceIdsVector(builder: flatbuffers.Builder, data: number[] | Uint16Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createProfilesFaceIdsVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startProfilesFaceIdsVector(builder: flatbuffers.Builder, numElems: number): void;
    static endShell(builder: flatbuffers.Builder): flatbuffers.Offset;
    static createShell(builder: flatbuffers.Builder, profilesOffset: flatbuffers.Offset, holesOffset: flatbuffers.Offset, pointsOffset: flatbuffers.Offset, bigProfilesOffset: flatbuffers.Offset, bigHolesOffset: flatbuffers.Offset, type: ShellType, profilesFaceIdsOffset: flatbuffers.Offset): flatbuffers.Offset;
}
