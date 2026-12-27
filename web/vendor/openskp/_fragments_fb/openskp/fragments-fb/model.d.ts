import * as flatbuffers from 'flatbuffers';
import { Attribute } from '../../openskp/fragments-fb/attribute.js';
import { Meshes } from '../../openskp/fragments-fb/meshes.js';
import { ModelIndex } from '../../openskp/fragments-fb/model-index.js';
import { Relation } from '../../openskp/fragments-fb/relation.js';
import { SpatialStructure } from '../../openskp/fragments-fb/spatial-structure.js';
export declare class Model {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): Model;
    static getRootAsModel(bb: flatbuffers.ByteBuffer, obj?: Model): Model;
    static getSizePrefixedRootAsModel(bb: flatbuffers.ByteBuffer, obj?: Model): Model;
    static bufferHasIdentifier(bb: flatbuffers.ByteBuffer): boolean;
    metadata(): string | null;
    metadata(optionalEncoding: flatbuffers.Encoding): string | Uint8Array | null;
    guids(index: number): string;
    guids(index: number, optionalEncoding: flatbuffers.Encoding): string | Uint8Array;
    guidsLength(): number;
    guidsItems(index: number): number | null;
    guidsItemsLength(): number;
    guidsItemsArray(): Uint32Array | null;
    maxLocalId(): number;
    localIds(index: number): number | null;
    localIdsLength(): number;
    localIdsArray(): Uint32Array | null;
    categories(index: number): string;
    categories(index: number, optionalEncoding: flatbuffers.Encoding): string | Uint8Array;
    categoriesLength(): number;
    meshes(obj?: Meshes): Meshes | null;
    attributes(index: number, obj?: Attribute): Attribute | null;
    attributesLength(): number;
    relations(index: number, obj?: Relation): Relation | null;
    relationsLength(): number;
    relationsItems(index: number): number | null;
    relationsItemsLength(): number;
    relationsItemsArray(): Int32Array | null;
    guid(): string | null;
    guid(optionalEncoding: flatbuffers.Encoding): string | Uint8Array | null;
    spatialStructure(obj?: SpatialStructure): SpatialStructure | null;
    uniqueAttributes(index: number): string;
    uniqueAttributes(index: number, optionalEncoding: flatbuffers.Encoding): string | Uint8Array;
    uniqueAttributesLength(): number;
    relationNames(index: number): string;
    relationNames(index: number, optionalEncoding: flatbuffers.Encoding): string | Uint8Array;
    relationNamesLength(): number;
    indexes(index: number, obj?: ModelIndex): ModelIndex | null;
    indexesLength(): number;
    static startModel(builder: flatbuffers.Builder): void;
    static addMetadata(builder: flatbuffers.Builder, metadataOffset: flatbuffers.Offset): void;
    static addGuids(builder: flatbuffers.Builder, guidsOffset: flatbuffers.Offset): void;
    static createGuidsVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startGuidsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addGuidsItems(builder: flatbuffers.Builder, guidsItemsOffset: flatbuffers.Offset): void;
    static createGuidsItemsVector(builder: flatbuffers.Builder, data: number[] | Uint32Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createGuidsItemsVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startGuidsItemsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addMaxLocalId(builder: flatbuffers.Builder, maxLocalId: number): void;
    static addLocalIds(builder: flatbuffers.Builder, localIdsOffset: flatbuffers.Offset): void;
    static createLocalIdsVector(builder: flatbuffers.Builder, data: number[] | Uint32Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createLocalIdsVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startLocalIdsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addCategories(builder: flatbuffers.Builder, categoriesOffset: flatbuffers.Offset): void;
    static createCategoriesVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startCategoriesVector(builder: flatbuffers.Builder, numElems: number): void;
    static addMeshes(builder: flatbuffers.Builder, meshesOffset: flatbuffers.Offset): void;
    static addAttributes(builder: flatbuffers.Builder, attributesOffset: flatbuffers.Offset): void;
    static createAttributesVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startAttributesVector(builder: flatbuffers.Builder, numElems: number): void;
    static addRelations(builder: flatbuffers.Builder, relationsOffset: flatbuffers.Offset): void;
    static createRelationsVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startRelationsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addRelationsItems(builder: flatbuffers.Builder, relationsItemsOffset: flatbuffers.Offset): void;
    static createRelationsItemsVector(builder: flatbuffers.Builder, data: number[] | Int32Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createRelationsItemsVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startRelationsItemsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addGuid(builder: flatbuffers.Builder, guidOffset: flatbuffers.Offset): void;
    static addSpatialStructure(builder: flatbuffers.Builder, spatialStructureOffset: flatbuffers.Offset): void;
    static addUniqueAttributes(builder: flatbuffers.Builder, uniqueAttributesOffset: flatbuffers.Offset): void;
    static createUniqueAttributesVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startUniqueAttributesVector(builder: flatbuffers.Builder, numElems: number): void;
    static addRelationNames(builder: flatbuffers.Builder, relationNamesOffset: flatbuffers.Offset): void;
    static createRelationNamesVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startRelationNamesVector(builder: flatbuffers.Builder, numElems: number): void;
    static addIndexes(builder: flatbuffers.Builder, indexesOffset: flatbuffers.Offset): void;
    static createIndexesVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startIndexesVector(builder: flatbuffers.Builder, numElems: number): void;
    static endModel(builder: flatbuffers.Builder): flatbuffers.Offset;
    static finishModelBuffer(builder: flatbuffers.Builder, offset: flatbuffers.Offset): void;
    static finishSizePrefixedModelBuffer(builder: flatbuffers.Builder, offset: flatbuffers.Offset): void;
}
