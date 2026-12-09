/**
 * The PredefinedType each IFC class the writer (write.ts) writes takes, in each schema: `at` is the place of its
 * attribute among the attributes after Tag (the index of the tail token the writer gives it), `enumeration` its type's
 * name and `values` the enumeration's items in the schema's order. A class with no PredefinedType in a schema is not
 * listed for it. The IFC4 and IFC4X3_ADD2 values are ifcopenshell 0.9's schema tables; the IFC2X3 values are the
 * IFC2X3_TC1 EXPRESS (buildingSMART), which ifcopenshell's IFC2X3 agrees with.
 */

/** an IFC schema the writer writes: IFC2X3, IFC4 or IFC4X3_ADD2 */
export type IfcSchemaVersion = "2x3" | "4" | "4x3";

/** one class's PredefinedType in one schema */
export interface PredefinedSlot {
  /** the index of the attribute among the attributes after Tag */
  readonly at: number;
  /** the name of the enumeration type */
  readonly enumeration: string;
  /** the enumeration's items */
  readonly values: readonly string[];
}

/** The PredefinedType slots, by the class's IFC name (upper case, as the writer names it), then by schema. */
export const PREDEFINED_TYPES: Readonly<Record<string, Readonly<Partial<Record<IfcSchemaVersion, PredefinedSlot>>>>> = {
  IFCAIRTERMINAL: { "4": { at: 0, enumeration: "IfcAirTerminalTypeEnum", values: ["DIFFUSER", "GRILLE", "LOUVRE", "REGISTER", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcAirTerminalTypeEnum", values: ["DIFFUSER", "GRILLE", "LOUVRE", "REGISTER", "USERDEFINED", "NOTDEFINED"] } },
  IFCBEAM: { "4": { at: 0, enumeration: "IfcBeamTypeEnum", values: ["BEAM", "JOIST", "HOLLOWCORE", "LINTEL", "SPANDREL", "T_BEAM", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcBeamTypeEnum", values: ["BEAM", "CORNICE", "DIAPHRAGM", "EDGEBEAM", "GIRDER_SEGMENT", "HATSTONE", "HOLLOWCORE", "JOIST", "LINTEL", "PIERCAP", "SPANDREL", "T_BEAM", "USERDEFINED", "NOTDEFINED"] } },
  IFCBOILER: { "4": { at: 0, enumeration: "IfcBoilerTypeEnum", values: ["WATER", "STEAM", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcBoilerTypeEnum", values: ["STEAM", "WATER", "USERDEFINED", "NOTDEFINED"] } },
  IFCCABLECARRIERFITTING: { "4": { at: 0, enumeration: "IfcCableCarrierFittingTypeEnum", values: ["BEND", "CROSS", "REDUCER", "TEE", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcCableCarrierFittingTypeEnum", values: ["BEND", "CONNECTOR", "CROSS", "JUNCTION", "REDUCER", "TEE", "TRANSITION", "USERDEFINED", "NOTDEFINED"] } },
  IFCCABLECARRIERSEGMENT: { "4": { at: 0, enumeration: "IfcCableCarrierSegmentTypeEnum", values: ["CABLELADDERSEGMENT", "CABLETRAYSEGMENT", "CABLETRUNKINGSEGMENT", "CONDUITSEGMENT", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcCableCarrierSegmentTypeEnum", values: ["CABLEBRACKET", "CABLELADDERSEGMENT", "CABLETRAYSEGMENT", "CABLETRUNKINGSEGMENT", "CATENARYWIRE", "CONDUITSEGMENT", "DROPPER", "USERDEFINED", "NOTDEFINED"] } },
  IFCCABLEFITTING: { "4": { at: 0, enumeration: "IfcCableFittingTypeEnum", values: ["CONNECTOR", "ENTRY", "EXIT", "JUNCTION", "TRANSITION", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcCableFittingTypeEnum", values: ["CONNECTOR", "ENTRY", "EXIT", "FANOUT", "JUNCTION", "TRANSITION", "USERDEFINED", "NOTDEFINED"] } },
  IFCCABLESEGMENT: { "4": { at: 0, enumeration: "IfcCableSegmentTypeEnum", values: ["BUSBARSEGMENT", "CABLESEGMENT", "CONDUCTORSEGMENT", "CORESEGMENT", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcCableSegmentTypeEnum", values: ["BUSBARSEGMENT", "CABLESEGMENT", "CONDUCTORSEGMENT", "CONTACTWIRESEGMENT", "CORESEGMENT", "FIBERSEGMENT", "FIBERTUBE", "OPTICALCABLESEGMENT", "STITCHWIRE", "WIREPAIRSEGMENT", "USERDEFINED", "NOTDEFINED"] } },
  IFCCOLUMN: { "4": { at: 0, enumeration: "IfcColumnTypeEnum", values: ["COLUMN", "PILASTER", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcColumnTypeEnum", values: ["COLUMN", "PIERSTEM", "PIERSTEM_SEGMENT", "PILASTER", "STANDCOLUMN", "USERDEFINED", "NOTDEFINED"] } },
  IFCCOMPRESSOR: { "4": { at: 0, enumeration: "IfcCompressorTypeEnum", values: ["DYNAMIC", "RECIPROCATING", "ROTARY", "SCROLL", "TROCHOIDAL", "SINGLESTAGE", "BOOSTER", "OPENTYPE", "HERMETIC", "SEMIHERMETIC", "WELDEDSHELLHERMETIC", "ROLLINGPISTON", "ROTARYVANE", "SINGLESCREW", "TWINSCREW", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcCompressorTypeEnum", values: ["BOOSTER", "DYNAMIC", "HERMETIC", "OPENTYPE", "RECIPROCATING", "ROLLINGPISTON", "ROTARY", "ROTARYVANE", "SCROLL", "SEMIHERMETIC", "SINGLESCREW", "SINGLESTAGE", "TROCHOIDAL", "TWINSCREW", "WELDEDSHELLHERMETIC", "USERDEFINED", "NOTDEFINED"] } },
  IFCCOVERING: { "2x3": { at: 0, enumeration: "IfcCoveringTypeEnum", values: ["CEILING", "FLOORING", "CLADDING", "ROOFING", "INSULATION", "MEMBRANE", "SLEEVING", "WRAPPING", "USERDEFINED", "NOTDEFINED"] }, "4": { at: 0, enumeration: "IfcCoveringTypeEnum", values: ["CEILING", "FLOORING", "CLADDING", "ROOFING", "MOLDING", "SKIRTINGBOARD", "INSULATION", "MEMBRANE", "SLEEVING", "WRAPPING", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcCoveringTypeEnum", values: ["CEILING", "CLADDING", "COPING", "FLOORING", "INSULATION", "MEMBRANE", "MOLDING", "ROOFING", "SKIRTINGBOARD", "SLEEVING", "TOPPING", "WRAPPING", "USERDEFINED", "NOTDEFINED"] } },
  IFCCURTAINWALL: { "4": { at: 0, enumeration: "IfcCurtainWallTypeEnum", values: ["USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcCurtainWallTypeEnum", values: ["USERDEFINED", "NOTDEFINED"] } },
  IFCDAMPER: { "4": { at: 0, enumeration: "IfcDamperTypeEnum", values: ["BACKDRAFTDAMPER", "BALANCINGDAMPER", "BLASTDAMPER", "CONTROLDAMPER", "FIREDAMPER", "FIRESMOKEDAMPER", "FUMEHOODEXHAUST", "GRAVITYDAMPER", "GRAVITYRELIEFDAMPER", "RELIEFDAMPER", "SMOKEDAMPER", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcDamperTypeEnum", values: ["BACKDRAFTDAMPER", "BALANCINGDAMPER", "BLASTDAMPER", "CONTROLDAMPER", "FIREDAMPER", "FIRESMOKEDAMPER", "FUMEHOODEXHAUST", "GRAVITYDAMPER", "GRAVITYRELIEFDAMPER", "RELIEFDAMPER", "SMOKEDAMPER", "USERDEFINED", "NOTDEFINED"] } },
  IFCDOOR: { "4": { at: 2, enumeration: "IfcDoorTypeEnum", values: ["DOOR", "GATE", "TRAPDOOR", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 2, enumeration: "IfcDoorTypeEnum", values: ["BOOM_BARRIER", "DOOR", "GATE", "TRAPDOOR", "TURNSTILE", "USERDEFINED", "NOTDEFINED"] } },
  IFCDUCTFITTING: { "4": { at: 0, enumeration: "IfcDuctFittingTypeEnum", values: ["BEND", "CONNECTOR", "ENTRY", "EXIT", "JUNCTION", "OBSTRUCTION", "TRANSITION", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcDuctFittingTypeEnum", values: ["BEND", "CONNECTOR", "ENTRY", "EXIT", "JUNCTION", "OBSTRUCTION", "TRANSITION", "USERDEFINED", "NOTDEFINED"] } },
  IFCDUCTSEGMENT: { "4": { at: 0, enumeration: "IfcDuctSegmentTypeEnum", values: ["RIGIDSEGMENT", "FLEXIBLESEGMENT", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcDuctSegmentTypeEnum", values: ["FLEXIBLESEGMENT", "RIGIDSEGMENT", "USERDEFINED", "NOTDEFINED"] } },
  IFCFAN: { "4": { at: 0, enumeration: "IfcFanTypeEnum", values: ["CENTRIFUGALFORWARDCURVED", "CENTRIFUGALRADIAL", "CENTRIFUGALBACKWARDINCLINEDCURVED", "CENTRIFUGALAIRFOIL", "TUBEAXIAL", "VANEAXIAL", "PROPELLORAXIAL", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcFanTypeEnum", values: ["CENTRIFUGALAIRFOIL", "CENTRIFUGALBACKWARDINCLINEDCURVED", "CENTRIFUGALFORWARDCURVED", "CENTRIFUGALRADIAL", "PROPELLORAXIAL", "TUBEAXIAL", "VANEAXIAL", "USERDEFINED", "NOTDEFINED"] } },
  IFCFOOTING: { "2x3": { at: 0, enumeration: "IfcFootingTypeEnum", values: ["FOOTING_BEAM", "PAD_FOOTING", "PILE_CAP", "STRIP_FOOTING", "USERDEFINED", "NOTDEFINED"] }, "4": { at: 0, enumeration: "IfcFootingTypeEnum", values: ["CAISSON_FOUNDATION", "FOOTING_BEAM", "PAD_FOOTING", "PILE_CAP", "STRIP_FOOTING", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcFootingTypeEnum", values: ["CAISSON_FOUNDATION", "FOOTING_BEAM", "PAD_FOOTING", "PILE_CAP", "STRIP_FOOTING", "USERDEFINED", "NOTDEFINED"] } },
  IFCFURNITURE: { "4": { at: 0, enumeration: "IfcFurnitureTypeEnum", values: ["CHAIR", "TABLE", "DESK", "BED", "FILECABINET", "SHELF", "SOFA", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcFurnitureTypeEnum", values: ["BED", "CHAIR", "DESK", "FILECABINET", "SHELF", "SOFA", "TABLE", "TECHNICALCABINET", "USERDEFINED", "NOTDEFINED"] } },
  IFCLIGHTFIXTURE: { "4": { at: 0, enumeration: "IfcLightFixtureTypeEnum", values: ["POINTSOURCE", "DIRECTIONSOURCE", "SECURITYLIGHTING", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcLightFixtureTypeEnum", values: ["DIRECTIONSOURCE", "POINTSOURCE", "SECURITYLIGHTING", "USERDEFINED", "NOTDEFINED"] } },
  IFCMECHANICALFASTENER: { "4": { at: 2, enumeration: "IfcMechanicalFastenerTypeEnum", values: ["ANCHORBOLT", "BOLT", "DOWEL", "NAIL", "NAILPLATE", "RIVET", "SCREW", "SHEARCONNECTOR", "STAPLE", "STUDSHEARCONNECTOR", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 2, enumeration: "IfcMechanicalFastenerTypeEnum", values: ["ANCHORBOLT", "BOLT", "CHAIN", "COUPLER", "DOWEL", "NAIL", "NAILPLATE", "RAILFASTENING", "RAILJOINT", "RIVET", "ROPE", "SCREW", "SHEARCONNECTOR", "STAPLE", "STUDSHEARCONNECTOR", "USERDEFINED", "NOTDEFINED"] } },
  IFCMEMBER: { "4": { at: 0, enumeration: "IfcMemberTypeEnum", values: ["BRACE", "CHORD", "COLLAR", "MEMBER", "MULLION", "PLATE", "POST", "PURLIN", "RAFTER", "STRINGER", "STRUT", "STUD", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcMemberTypeEnum", values: ["ARCH_SEGMENT", "BRACE", "CHORD", "COLLAR", "MEMBER", "MULLION", "PLATE", "POST", "PURLIN", "RAFTER", "STAY_CABLE", "STIFFENING_RIB", "STRINGER", "STRUCTURALCABLE", "STRUT", "STUD", "SUSPENDER", "SUSPENSION_CABLE", "TIEBAR", "USERDEFINED", "NOTDEFINED"] } },
  IFCOUTLET: { "4": { at: 0, enumeration: "IfcOutletTypeEnum", values: ["AUDIOVISUALOUTLET", "COMMUNICATIONSOUTLET", "POWEROUTLET", "DATAOUTLET", "TELEPHONEOUTLET", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcOutletTypeEnum", values: ["AUDIOVISUALOUTLET", "COMMUNICATIONSOUTLET", "DATAOUTLET", "POWEROUTLET", "TELEPHONEOUTLET", "USERDEFINED", "NOTDEFINED"] } },
  IFCPIPEFITTING: { "4": { at: 0, enumeration: "IfcPipeFittingTypeEnum", values: ["BEND", "CONNECTOR", "ENTRY", "EXIT", "JUNCTION", "OBSTRUCTION", "TRANSITION", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcPipeFittingTypeEnum", values: ["BEND", "CONNECTOR", "ENTRY", "EXIT", "JUNCTION", "OBSTRUCTION", "TRANSITION", "USERDEFINED", "NOTDEFINED"] } },
  IFCPIPESEGMENT: { "4": { at: 0, enumeration: "IfcPipeSegmentTypeEnum", values: ["CULVERT", "FLEXIBLESEGMENT", "RIGIDSEGMENT", "GUTTER", "SPOOL", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcPipeSegmentTypeEnum", values: ["CULVERT", "FLEXIBLESEGMENT", "GUTTER", "RIGIDSEGMENT", "SPOOL", "USERDEFINED", "NOTDEFINED"] } },
  IFCPLATE: { "4": { at: 0, enumeration: "IfcPlateTypeEnum", values: ["CURTAIN_PANEL", "SHEET", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcPlateTypeEnum", values: ["BASE_PLATE", "COVER_PLATE", "CURTAIN_PANEL", "FLANGE_PLATE", "GUSSET_PLATE", "SHEET", "SPLICE_PLATE", "STIFFENER_PLATE", "WEB_PLATE", "USERDEFINED", "NOTDEFINED"] } },
  IFCPUMP: { "4": { at: 0, enumeration: "IfcPumpTypeEnum", values: ["CIRCULATOR", "ENDSUCTION", "SPLITCASE", "SUBMERSIBLEPUMP", "SUMPPUMP", "VERTICALINLINE", "VERTICALTURBINE", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcPumpTypeEnum", values: ["CIRCULATOR", "ENDSUCTION", "SPLITCASE", "SUBMERSIBLEPUMP", "SUMPPUMP", "VERTICALINLINE", "VERTICALTURBINE", "USERDEFINED", "NOTDEFINED"] } },
  IFCRAILING: { "2x3": { at: 0, enumeration: "IfcRailingTypeEnum", values: ["HANDRAIL", "GUARDRAIL", "BALUSTRADE", "USERDEFINED", "NOTDEFINED"] }, "4": { at: 0, enumeration: "IfcRailingTypeEnum", values: ["HANDRAIL", "GUARDRAIL", "BALUSTRADE", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcRailingTypeEnum", values: ["BALUSTRADE", "FENCE", "GUARDRAIL", "HANDRAIL", "USERDEFINED", "NOTDEFINED"] } },
  IFCRAMP: { "4": { at: 0, enumeration: "IfcRampTypeEnum", values: ["STRAIGHT_RUN_RAMP", "TWO_STRAIGHT_RUN_RAMP", "QUARTER_TURN_RAMP", "TWO_QUARTER_TURN_RAMP", "HALF_TURN_RAMP", "SPIRAL_RAMP", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcRampTypeEnum", values: ["HALF_TURN_RAMP", "QUARTER_TURN_RAMP", "SPIRAL_RAMP", "STRAIGHT_RUN_RAMP", "TWO_QUARTER_TURN_RAMP", "TWO_STRAIGHT_RUN_RAMP", "USERDEFINED", "NOTDEFINED"] } },
  IFCROOF: { "4": { at: 0, enumeration: "IfcRoofTypeEnum", values: ["FLAT_ROOF", "SHED_ROOF", "GABLE_ROOF", "HIP_ROOF", "HIPPED_GABLE_ROOF", "GAMBREL_ROOF", "MANSARD_ROOF", "BARREL_ROOF", "RAINBOW_ROOF", "BUTTERFLY_ROOF", "PAVILION_ROOF", "DOME_ROOF", "FREEFORM", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcRoofTypeEnum", values: ["BARREL_ROOF", "BUTTERFLY_ROOF", "DOME_ROOF", "FLAT_ROOF", "FREEFORM", "GABLE_ROOF", "GAMBREL_ROOF", "HIPPED_GABLE_ROOF", "HIP_ROOF", "MANSARD_ROOF", "PAVILION_ROOF", "RAINBOW_ROOF", "SHED_ROOF", "USERDEFINED", "NOTDEFINED"] } },
  IFCSANITARYTERMINAL: { "4": { at: 0, enumeration: "IfcSanitaryTerminalTypeEnum", values: ["BATH", "BIDET", "CISTERN", "SHOWER", "SINK", "SANITARYFOUNTAIN", "TOILETPAN", "URINAL", "WASHHANDBASIN", "WCSEAT", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcSanitaryTerminalTypeEnum", values: ["BATH", "BIDET", "CISTERN", "SANITARYFOUNTAIN", "SHOWER", "SINK", "TOILETPAN", "URINAL", "WASHHANDBASIN", "WCSEAT", "USERDEFINED", "NOTDEFINED"] } },
  IFCSLAB: { "2x3": { at: 0, enumeration: "IfcSlabTypeEnum", values: ["FLOOR", "ROOF", "LANDING", "BASESLAB", "USERDEFINED", "NOTDEFINED"] }, "4": { at: 0, enumeration: "IfcSlabTypeEnum", values: ["FLOOR", "ROOF", "LANDING", "BASESLAB", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcSlabTypeEnum", values: ["APPROACH_SLAB", "BASESLAB", "FLOOR", "LANDING", "PAVING", "ROOF", "SIDEWALK", "TRACKSLAB", "WEARING", "USERDEFINED", "NOTDEFINED"] } },
  IFCSPACEHEATER: { "4": { at: 0, enumeration: "IfcSpaceHeaterTypeEnum", values: ["CONVECTOR", "RADIATOR", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcSpaceHeaterTypeEnum", values: ["CONVECTOR", "RADIATOR", "USERDEFINED", "NOTDEFINED"] } },
  IFCRAMPFLIGHT: { "4": { at: 0, enumeration: "IfcRampFlightTypeEnum", values: ["STRAIGHT", "SPIRAL", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcRampFlightTypeEnum", values: ["SPIRAL", "STRAIGHT", "USERDEFINED", "NOTDEFINED"] } },
  IFCSTAIRFLIGHT: { "4": { at: 4, enumeration: "IfcStairFlightTypeEnum", values: ["STRAIGHT", "WINDER", "SPIRAL", "CURVED", "FREEFORM", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 4, enumeration: "IfcStairFlightTypeEnum", values: ["CURVED", "FREEFORM", "SPIRAL", "STRAIGHT", "WINDER", "USERDEFINED", "NOTDEFINED"] } },
  IFCSTAIR: { "4": { at: 0, enumeration: "IfcStairTypeEnum", values: ["STRAIGHT_RUN_STAIR", "TWO_STRAIGHT_RUN_STAIR", "QUARTER_WINDING_STAIR", "QUARTER_TURN_STAIR", "HALF_WINDING_STAIR", "HALF_TURN_STAIR", "TWO_QUARTER_WINDING_STAIR", "TWO_QUARTER_TURN_STAIR", "THREE_QUARTER_WINDING_STAIR", "THREE_QUARTER_TURN_STAIR", "SPIRAL_STAIR", "DOUBLE_RETURN_STAIR", "CURVED_RUN_STAIR", "TWO_CURVED_RUN_STAIR", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcStairTypeEnum", values: ["CURVED_RUN_STAIR", "DOUBLE_RETURN_STAIR", "HALF_TURN_STAIR", "HALF_WINDING_STAIR", "LADDER", "QUARTER_TURN_STAIR", "QUARTER_WINDING_STAIR", "SPIRAL_STAIR", "STRAIGHT_RUN_STAIR", "THREE_QUARTER_TURN_STAIR", "THREE_QUARTER_WINDING_STAIR", "TWO_CURVED_RUN_STAIR", "TWO_QUARTER_TURN_STAIR", "TWO_QUARTER_WINDING_STAIR", "TWO_STRAIGHT_RUN_STAIR", "USERDEFINED", "NOTDEFINED"] } },
  IFCVALVE: { "4": { at: 0, enumeration: "IfcValveTypeEnum", values: ["AIRRELEASE", "ANTIVACUUM", "CHANGEOVER", "CHECK", "COMMISSIONING", "DIVERTING", "DRAWOFFCOCK", "DOUBLECHECK", "DOUBLEREGULATING", "FAUCET", "FLUSHING", "GASCOCK", "GASTAP", "ISOLATING", "MIXING", "PRESSUREREDUCING", "PRESSURERELIEF", "REGULATING", "SAFETYCUTOFF", "STEAMTRAP", "STOPCOCK", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcValveTypeEnum", values: ["AIRRELEASE", "ANTIVACUUM", "CHANGEOVER", "CHECK", "COMMISSIONING", "DIVERTING", "DOUBLECHECK", "DOUBLEREGULATING", "DRAWOFFCOCK", "FAUCET", "FLUSHING", "GASCOCK", "GASTAP", "ISOLATING", "MIXING", "PRESSUREREDUCING", "PRESSURERELIEF", "REGULATING", "SAFETYCUTOFF", "STEAMTRAP", "STOPCOCK", "USERDEFINED", "NOTDEFINED"] } },
  IFCWALL: { "4": { at: 0, enumeration: "IfcWallTypeEnum", values: ["MOVABLE", "PARAPET", "PARTITIONING", "PLUMBINGWALL", "SHEAR", "SOLIDWALL", "STANDARD", "POLYGONAL", "ELEMENTEDWALL", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcWallTypeEnum", values: ["ELEMENTEDWALL", "MOVABLE", "PARAPET", "PARTITIONING", "PLUMBINGWALL", "POLYGONAL", "RETAININGWALL", "SHEAR", "SOLIDWALL", "STANDARD", "WAVEWALL", "USERDEFINED", "NOTDEFINED"] } },
  IFCWINDOW: { "4": { at: 2, enumeration: "IfcWindowTypeEnum", values: ["WINDOW", "SKYLIGHT", "LIGHTDOME", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 2, enumeration: "IfcWindowTypeEnum", values: ["LIGHTDOME", "SKYLIGHT", "WINDOW", "USERDEFINED", "NOTDEFINED"] } },
  IFCWALLSTANDARDCASE: { "4": { at: 0, enumeration: "IfcWallTypeEnum", values: ["MOVABLE", "PARAPET", "PARTITIONING", "PLUMBINGWALL", "SHEAR", "SOLIDWALL", "STANDARD", "POLYGONAL", "ELEMENTEDWALL", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcWallTypeEnum", values: ["ELEMENTEDWALL", "MOVABLE", "PARAPET", "PARTITIONING", "PLUMBINGWALL", "POLYGONAL", "RETAININGWALL", "SHEAR", "SOLIDWALL", "STANDARD", "WAVEWALL", "USERDEFINED", "NOTDEFINED"] } },
  IFCBUILDINGELEMENTPROXY: { "4": { at: 0, enumeration: "IfcBuildingElementProxyTypeEnum", values: ["COMPLEX", "ELEMENT", "PARTIAL", "PROVISIONFORVOID", "PROVISIONFORSPACE", "USERDEFINED", "NOTDEFINED"] }, "4x3": { at: 0, enumeration: "IfcBuildingElementProxyTypeEnum", values: ["COMPLEX", "ELEMENT", "PARTIAL", "PROVISIONFORSPACE", "PROVISIONFORVOID", "USERDEFINED", "NOTDEFINED"] } },
};

/** The PredefinedType slot of an IFC class in a schema, or undefined when the class has none there. */
export function predefinedSlotOf(entity: string, version: IfcSchemaVersion): PredefinedSlot | undefined {
  // own keys only: a name such as `constructor` is no class (a prototype's property is not a slot)
  if (!Object.hasOwn(PREDEFINED_TYPES, entity)) return undefined;
  const bySchema = PREDEFINED_TYPES[entity];
  return Object.hasOwn(bySchema, version) ? bySchema[version] : undefined;
}

/**
 * The enumerated attribute IFC2X3 gives a roof, stair or ramp in place of a PredefinedType: its ShapeType, which is
 * mandatory in IFC2X3 (not OPTIONAL), so it is never `$`. The items are IFC2X3_TC1.exp's (IfcRoofTypeEnum, IfcStairTypeEnum,
 * IfcRampTypeEnum), in the schema's order; IfcRoofTypeEnum has no USERDEFINED.
 */
export const SHAPE_TYPES: Readonly<Record<string, { readonly enumeration: string; readonly values: readonly string[] }>> = {
  IFCROOF: {
    enumeration: "IfcRoofTypeEnum",
    values: ["FLAT_ROOF", "SHED_ROOF", "GABLE_ROOF", "HIP_ROOF", "HIPPED_GABLE_ROOF", "GAMBREL_ROOF", "MANSARD_ROOF", "BARREL_ROOF", "RAINBOW_ROOF", "BUTTERFLY_ROOF", "PAVILION_ROOF", "DOME_ROOF", "FREEFORM", "NOTDEFINED"],
  },
  IFCSTAIR: {
    enumeration: "IfcStairTypeEnum",
    values: ["STRAIGHT_RUN_STAIR", "TWO_STRAIGHT_RUN_STAIR", "QUARTER_WINDING_STAIR", "QUARTER_TURN_STAIR", "HALF_WINDING_STAIR", "HALF_TURN_STAIR", "TWO_QUARTER_WINDING_STAIR", "TWO_QUARTER_TURN_STAIR", "THREE_QUARTER_WINDING_STAIR", "THREE_QUARTER_TURN_STAIR", "SPIRAL_STAIR", "DOUBLE_RETURN_STAIR", "CURVED_RUN_STAIR", "TWO_CURVED_RUN_STAIR", "USERDEFINED", "NOTDEFINED"],
  },
  IFCRAMP: {
    enumeration: "IfcRampTypeEnum",
    values: ["STRAIGHT_RUN_RAMP", "TWO_STRAIGHT_RUN_RAMP", "QUARTER_TURN_RAMP", "TWO_QUARTER_TURN_RAMP", "HALF_TURN_RAMP", "SPIRAL_RAMP", "USERDEFINED", "NOTDEFINED"],
  },
};

/** The ShapeType slot of an IFC2X3 roof, stair or ramp, or undefined for any other class. */
export function shapeTypeOf(entity: string): (typeof SHAPE_TYPES)[string] | undefined {
  return Object.hasOwn(SHAPE_TYPES, entity) ? SHAPE_TYPES[entity] : undefined;
}

/**
 * IfcSpace's enumerated attribute in each schema the writer writes, with its items: IFC4 and IFC4X3 give the space a
 * PredefinedType (IfcSpaceTypeEnum: IFC4's from ifcopenshell 0.9's IFC4 schema, IFC4X3_ADD2's from its IFC4X3_ADD2 schema);
 * IFC2X3 gives it an InteriorOrExteriorSpace (IfcInternalOrExternalEnum, from IFC2X3_TC1.exp), which is mandatory there.
 */
export const SPACE_TYPES: Readonly<Record<IfcSchemaVersion, { readonly attribute: string; readonly enumeration: string; readonly values: readonly string[] }>> = {
  "2x3": { attribute: "InteriorOrExteriorSpace", enumeration: "IfcInternalOrExternalEnum", values: ["INTERNAL", "EXTERNAL", "NOTDEFINED"] },
  "4": { attribute: "PredefinedType", enumeration: "IfcSpaceTypeEnum", values: ["SPACE", "PARKING", "GFA", "INTERNAL", "EXTERNAL", "USERDEFINED", "NOTDEFINED"] },
  "4x3": { attribute: "PredefinedType", enumeration: "IfcSpaceTypeEnum", values: ["BERTH", "EXTERNAL", "GFA", "INTERNAL", "PARKING", "SPACE", "USERDEFINED", "NOTDEFINED"] },
};
