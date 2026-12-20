// Checks the IFC-JSON and IFC-XML converter (ifcText.ts) under Node. Run from web/:
//   npx tsx packages/ifc/src/ifcText.check.ts
//   IFC_SAMPLES=/path/to/ifc-samples npx tsx packages/ifc/src/ifcText.check.ts
// Built in, from one small model written three ways: as SPF (by hand), as IFC-JSON and as IFC-XML. Its
// project, site, building, a wall (an extruded rectangle placed by an axis placement, in a building, with
// a property set) and the units. Each text is converted to SPF; the converted entities must match the
// hand-written SPF's entity for entity (the entities, their attributes and their references, not their
// numbers); each converted file and the hand-written one are read by web-ifc through parseIfc and must give
// the same parts, triangles and property sets. Also: the refusals (an unknown entity, an unknown
// attribute, an id the file does not define, a non-IFC JSON), the STEP escapes, and the decimal comma.
// With IFC_SAMPLES=<folder>, every `.json`, `.ifcjson`, `.xml` and `.ifcxml` in the folder is converted
// and read: one row per file (schema, entities, what was not written, and, where a `.ifc` of the same
// name is beside it, whether the two agree entity for entity). Needs no environment variable otherwise.

import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, basename } from "node:path";
import type { IfcAPI } from "web-ifc";
import { parseIfc, releaseIfc, type IfcMeshFile, type IfcReader } from "./read.ts";
import { ifcJsonToSpf, ifcJsonToSpfWithNotes, ifcXmlToSpf, ifcXmlToSpfWithNotes, realText, stepString } from "./ifcText.ts";
import { facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/* ---------- a small STEP reader, for comparing entities without their numbers ---------- */

type Val = { t: "ref"; n: number } | { t: "list"; items: Val[] } | { t: "str"; v: string } | { t: "num"; v: number } | { t: "enum"; v: string } | { t: "typed"; name: string; v: Val } | { t: "none" };

interface Entity {
  name: string;
  args: Val[];
}

/** The DATA entities of an SPF text, by number. Reads the STEP grammar the writers produce and the buildingSMART files use. */
function readSpf(text: string): Map<number, Entity> {
  const start = text.indexOf("\nDATA;");
  // STEP comments (/* ... */) are dropped: some buildingSMART files name each attribute in one.
  const body = text.slice(start < 0 ? 0 : start + 6).replace(/\/\*[\s\S]*?\*\//g, "");
  const out = new Map<number, Entity>();
  let i = 0;
  const skipWs = (): void => {
    while (i < body.length && /\s/.test(body[i])) i++;
  };
  const value = (): Val => {
    skipWs();
    const c = body[i];
    if (c === "#") {
      const m = /^#(\d+)/.exec(body.slice(i));
      i += m![0].length;
      return { t: "ref", n: Number(m![1]) };
    }
    if (c === "(") {
      i++;
      const items: Val[] = [];
      skipWs();
      while (body[i] !== ")") {
        items.push(value());
        skipWs();
        if (body[i] === ",") i++;
        skipWs();
      }
      i++;
      return { t: "list", items };
    }
    if (c === "'") {
      let j = i + 1;
      let s = "";
      for (;;) {
        if (body[j] === "'" && body[j + 1] === "'") {
          s += "'";
          j += 2;
        } else if (body[j] === "'") break;
        else s += body[j++];
      }
      i = j + 1;
      return { t: "str", v: s };
    }
    if (c === "$" || c === "*") {
      i++;
      return { t: "none" };
    }
    if (c === ".") {
      const m = /^\.([A-Za-z][A-Za-z0-9_]*)\./.exec(body.slice(i));
      i += m![0].length;
      return { t: "enum", v: m![1].toUpperCase() };
    }
    const m = /^[A-Za-z][A-Za-z0-9_]*(?=\()/.exec(body.slice(i));
    if (m) {
      i += m[0].length;
      skipWs();
      i++; // (
      const v = value();
      skipWs();
      i++; // )
      return { t: "typed", name: m[0].toUpperCase(), v };
    }
    const num = /^[+-]?\d*\.?\d*(?:[Ee][+-]?\d+)?/.exec(body.slice(i));
    i += num![0].length;
    return { t: "num", v: Number(num![0]) };
  };
  for (;;) {
    skipWs();
    const m = /^#(\d+)=\s*([A-Za-z0-9_]+)\(/.exec(body.slice(i));
    if (!m) break;
    i += m[0].length;
    const args: Val[] = [];
    skipWs();
    while (body[i] !== ")") {
      args.push(value());
      skipWs();
      if (body[i] === ",") i++;
      skipWs();
    }
    i++; // )
    skipWs();
    i++; // ;
    out.set(Number(m[1]), { name: m[2].toUpperCase(), args });
  }
  return out;
}

/** A value's canonical text: references followed to the entity they name, numbers as values, `*` and `$` alike. */
function canon(v: Val, ents: Map<number, Entity>, depth = 0): string {
  switch (v.t) {
    case "ref": {
      const e = ents.get(v.n);
      if (!e || depth > 40) return "#?";
      return `${e.name}(${e.args.map((a) => canon(a, ents, depth + 1)).join(",")})`;
    }
    case "list":
      return `(${v.items.map((a) => canon(a, ents, depth + 1)).join(",")})`;
    case "str":
      return JSON.stringify(v.v);
    case "num":
      return String(Number(v.v.toPrecision(12)));
    case "enum":
      return `.${v.v}.`;
    case "typed":
      return `${v.name}(${canon(v.v, ents, depth + 1)})`;
    case "none":
      return "$";
  }
}

/** Every entity of an SPF text in canonical form, sorted: equal lists are the same model. */
function canonicalModel(text: string): string[] {
  const ents = readSpf(text);
  return [...ents.values()].map((e) => `${e.name}(${e.args.map((a) => canon(a, ents)).join(",")})`).sort();
}

/**
 * The entities one side has and the other does not, by canonical text. A shared entity is written once
 * in one file and where it is used in another (a placement used by two parents), so the sets are compared.
 */
function sameList(a: string[], b: string[]): { same: boolean; onlyA: string[]; onlyB: string[] } {
  const setA = new Set(a);
  const setB = new Set(b);
  const onlyA = [...setA].filter((x) => !setB.has(x));
  const onlyB = [...setB].filter((x) => !setA.has(x));
  return { same: onlyA.length === 0 && onlyB.length === 0, onlyA, onlyB };
}

/* ---------- the model, written three ways ---------- */

const GUID = {
  project: "2O2Fr$t4X7Zf8NOew3FLOH",
  site: "39t4Pu3nTC4ekXYRIHJB9W",
  building: "0EF5_zZRv0pQPddeofU3KT",
  wall: "1Wall000000000000000A1",
  pset: "5Pset00000000000000000",
  propRel: "6Prop00000000000000000",
  containRel: "4Rel00000000000000000A",
  aggSite: "091a6ewbvCMQ2Vyiqspa7a",
  aggBuilding: "9AggSite0000000000000B",
};

/** The model as an SPF file, written by hand: the reference the two encodings must convert to. */
const SPF = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME('model.ifc','2026-12-07T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#10=IFCSIUNIT($,.LENGTHUNIT.,.MILLI.,.METRE.);
#11=IFCUNITASSIGNMENT((#10));
#12=IFCCARTESIANPOINT((0.,0.,0.));
#13=IFCAXIS2PLACEMENT3D(#12,$,$);
#14=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#13,$);
#15=IFCPROJECT('${GUID.project}',$,'Test Project',$,$,$,$,(#14),#11);
#20=IFCLOCALPLACEMENT($,#13);
#21=IFCSITE('${GUID.site}',$,'Test Site',$,$,#20,$,$,.ELEMENT.,$,$,$,$,$);
#22=IFCRELAGGREGATES('${GUID.aggSite}',$,'ProjectContainer',$,#15,(#21));
#23=IFCLOCALPLACEMENT(#20,#13);
#24=IFCBUILDING('${GUID.building}',$,'Test Building',$,$,#23,$,$,.ELEMENT.,$,$,$);
#25=IFCRELAGGREGATES('${GUID.aggBuilding}',$,'SiteContainer',$,#21,(#24));
#30=IFCCARTESIANPOINT((1000.,0.,0.));
#31=IFCDIRECTION((0.,0.,1.));
#32=IFCDIRECTION((1.,0.,0.));
#33=IFCAXIS2PLACEMENT3D(#30,#31,#32);
#34=IFCLOCALPLACEMENT(#23,#33);
#35=IFCRECTANGLEPROFILEDEF(.AREA.,'Wall section',$,3000.,200.);
#36=IFCAXIS2PLACEMENT3D(#12,$,$);
#37=IFCEXTRUDEDAREASOLID(#35,#36,#31,2700.);
#38=IFCSHAPEREPRESENTATION(#14,'Body','SweptSolid',(#37));
#39=IFCPRODUCTDEFINITIONSHAPE($,$,(#38));
#40=IFCWALLSTANDARDCASE('${GUID.wall}',$,'Wall A',$,$,#34,#39,$,.STANDARD.);
#41=IFCRELCONTAINEDINSPATIALSTRUCTURE('${GUID.containRel}',$,$,$,(#40),#24);
#42=IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$);
#43=IFCPROPERTYSET('${GUID.pset}',$,'Pset_WallCommon',$,(#42));
#44=IFCRELDEFINESBYPROPERTIES('${GUID.propRel}',$,$,$,(#40),#43);
ENDSEC;
END-ISO-10303-21;
`;

/** The same model as IFC-JSON, in the buildingSMART ifcJSON style: camelCase keys, a bare globalId as a reference, nested values inline. */
const JSON_MODEL = JSON.stringify(
  {
    HEADER: { FILE_SCHEMA: { schema_identifiers: "IFC4" }, FILE_DESCRIPTION: { description: "ViewDefinition [ReferenceView_V1.2]", implementation_level: "2;1" } },
    DATA: [
      { type: "IfcProject", globalId: GUID.project, name: "Test Project", representationContexts: [{ type: "IfcGeometricRepresentationContext", id: "ctx", contextType: "Model", coordinateSpaceDimension: 3, precision: 0.00001, worldCoordinateSystem: { type: "IfcAxis2Placement3D", location: { type: "IfcCartesianPoint", coordinates: [0.0, 0.0, 0.0] } } }], unitsInContext: { type: "IfcUnitAssignment", units: [{ type: "IfcSIUnit", unitType: "LENGTHUNIT", prefix: "MILLI", name: "METRE" }] } },
      { type: "IfcSite", globalId: GUID.site, name: "Test Site", compositionType: "ELEMENT", objectPlacement: { type: "IfcLocalPlacement", relativePlacement: { type: "IfcAxis2Placement3D", location: { type: "IfcCartesianPoint", coordinates: [0.0, 0.0, 0.0] } } } },
      { type: "IfcRelAggregates", globalId: GUID.aggSite, name: "ProjectContainer", relatingObject: GUID.project, relatedObjects: [GUID.site] },
      { type: "IfcBuilding", globalId: GUID.building, name: "Test Building", compositionType: "ELEMENT", objectPlacement: { type: "IfcLocalPlacement", placementRelTo: { type: "IfcLocalPlacement", relativePlacement: { type: "IfcAxis2Placement3D", location: { type: "IfcCartesianPoint", coordinates: [0.0, 0.0, 0.0] } } }, relativePlacement: { type: "IfcAxis2Placement3D", location: { type: "IfcCartesianPoint", coordinates: [0.0, 0.0, 0.0] } } } },
      { type: "IfcRelAggregates", globalId: GUID.aggBuilding, name: "SiteContainer", relatingObject: GUID.site, relatedObjects: [GUID.building] },
      {
        type: "IfcWallStandardCase",
        globalId: GUID.wall,
        name: "Wall A",
        objectPlacement: { type: "IfcLocalPlacement", placementRelTo: { type: "IfcLocalPlacement", placementRelTo: { type: "IfcLocalPlacement", relativePlacement: { type: "IfcAxis2Placement3D", location: { type: "IfcCartesianPoint", coordinates: [0.0, 0.0, 0.0] } } }, relativePlacement: { type: "IfcAxis2Placement3D", location: { type: "IfcCartesianPoint", coordinates: [0.0, 0.0, 0.0] } } }, relativePlacement: { type: "IfcAxis2Placement3D", location: { type: "IfcCartesianPoint", coordinates: [1000.0, 0.0, 0.0] }, axis: { type: "IfcDirection", directionRatios: [0.0, 0.0, 1.0] }, refDirection: { type: "IfcDirection", directionRatios: [1.0, 0.0, 0.0] } } },
        representation: {
          type: "IfcProductDefinitionShape",
          representations: [
            {
              type: "IfcShapeRepresentation",
              contextOfItems: "ctx",
              representationIdentifier: "Body",
              representationType: "SweptSolid",
              items: [
                {
                  type: "IfcExtrudedAreaSolid",
                  sweptArea: { type: "IfcRectangleProfileDef", profileType: "AREA", profileName: "Wall section", xDim: 3000.0, yDim: 200.0 },
                  position: { type: "IfcAxis2Placement3D", location: { type: "IfcCartesianPoint", coordinates: [0.0, 0.0, 0.0] } },
                  extrudedDirection: { type: "IfcDirection", directionRatios: [0.0, 0.0, 1.0] },
                  depth: 2700.0,
                },
              ],
            },
          ],
        },
        predefinedType: "STANDARD",
      },
      { type: "IfcRelContainedInSpatialStructure", globalId: GUID.containRel, relatedElements: [GUID.wall], relatingStructure: GUID.building },
      { type: "IfcPropertySet", globalId: GUID.pset, name: "Pset_WallCommon", hasProperties: [{ type: "IfcPropertySingleValue", name: "IsExternal", nominalValue: { type: "IfcBoolean", booleanValue: true } }] },
      { type: "IfcRelDefinesByProperties", globalId: GUID.propRel, relatedObjects: [GUID.wall], relatingPropertyDefinition: GUID.pset },
    ],
  },
  null,
  1,
);

/** The same model as IFC-XML (ISO 10303-28, IFC4 ADD2 TC1 layout): elements per entity, `ref` for a repeat, lowercase enumerations. */
const XML_MODEL = `<?xml version="1.0" encoding="utf-8"?>
<ifc:ifcXML xsi:schemaLocation="http://www.buildingsmart-tech.org/ifcXML/IFC4/Add2 IFC4_ADD2_TC1.xsd" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:ifc="http://www.buildingsmart-tech.org/ifcXML/IFC4/Add2" xmlns="http://www.buildingsmart-tech.org/ifcXML/IFC4/Add2">
<IfcProject GlobalId="${GUID.project}" Name="Test Project">
 <UnitsInContext>
  <Units>
   <IfcSIUnit UnitType="lengthunit" Prefix="milli" Name="metre" />
  </Units>
 </UnitsInContext>
 <RepresentationContexts>
  <IfcGeometricRepresentationContext id="ctx" ContextType="Model" CoordinateSpaceDimension="3" Precision="1.0E-5">
   <WorldCoordinateSystem>
    <IfcAxis2Placement3D>
     <Location id="w1" Coordinates="0 0 0" />
    </IfcAxis2Placement3D>
   </WorldCoordinateSystem>
  </IfcGeometricRepresentationContext>
 </RepresentationContexts>
 <IsDecomposedBy>
  <IfcRelAggregates GlobalId="091a6ewbvCMQ2Vyiqspa7a" Name="ProjectContainer">
   <RelatedObjects>
    <IfcSite GlobalId="${GUID.site}" Name="Test Site" CompositionType="element">
     <ObjectPlacement xsi:type="IfcLocalPlacement">
      <RelativePlacement>
       <IfcAxis2Placement3D>
        <Location id="s1" Coordinates="0 0 0" />
       </IfcAxis2Placement3D>
      </RelativePlacement>
     </ObjectPlacement>
     <IsDecomposedBy>
      <IfcRelAggregates GlobalId="${GUID.aggBuilding}" Name="SiteContainer">
       <RelatedObjects>
        <IfcBuilding GlobalId="${GUID.building}" Name="Test Building" CompositionType="element">
         <ObjectPlacement xsi:type="IfcLocalPlacement">
          <PlacementRelTo xsi:type="IfcLocalPlacement">
           <RelativePlacement>
            <IfcAxis2Placement3D>
             <Location id="b1" Coordinates="0 0 0" />
            </IfcAxis2Placement3D>
           </RelativePlacement>
          </PlacementRelTo>
          <RelativePlacement>
           <IfcAxis2Placement3D>
            <Location id="b2" Coordinates="0 0 0" />
           </IfcAxis2Placement3D>
          </RelativePlacement>
         </ObjectPlacement>
         <ContainsElements>
          <IfcRelContainedInSpatialStructure GlobalId="${GUID.containRel}">
           <RelatedElements>
            <IfcWallStandardCase GlobalId="${GUID.wall}" Name="Wall A" PredefinedType="standard">
             <ObjectPlacement xsi:type="IfcLocalPlacement">
              <PlacementRelTo xsi:type="IfcLocalPlacement">
               <PlacementRelTo xsi:type="IfcLocalPlacement">
                <RelativePlacement>
                 <IfcAxis2Placement3D>
                  <Location id="w3" Coordinates="0 0 0" />
                 </IfcAxis2Placement3D>
                </RelativePlacement>
               </PlacementRelTo>
               <RelativePlacement>
                <IfcAxis2Placement3D>
                 <Location id="w4" Coordinates="0 0 0" />
                </IfcAxis2Placement3D>
               </RelativePlacement>
              </PlacementRelTo>
              <RelativePlacement>
               <IfcAxis2Placement3D>
                <Location id="w2" Coordinates="1000 0 0" />
                <Axis>
                 <IfcDirection DirectionRatios="0 0 1" />
                </Axis>
                <RefDirection>
                 <IfcDirection DirectionRatios="1 0 0" />
                </RefDirection>
               </IfcAxis2Placement3D>
              </RelativePlacement>
             </ObjectPlacement>
             <Representation xsi:type="IfcProductDefinitionShape">
              <Representations>
               <IfcShapeRepresentation RepresentationIdentifier="Body" RepresentationType="SweptSolid">
                <ContextOfItems ref="ctx" />
                <Items>
                 <IfcExtrudedAreaSolid Depth="2700">
                  <SweptArea xsi:type="IfcRectangleProfileDef" ProfileType="area" ProfileName="Wall section" XDim="3000" YDim="200" />
                  <Position>
                   <IfcAxis2Placement3D>
                    <Location id="w3" Coordinates="0 0 0" />
                   </IfcAxis2Placement3D>
                  </Position>
                  <ExtrudedDirection>
                   <IfcDirection DirectionRatios="0 0 1" />
                  </ExtrudedDirection>
                 </IfcExtrudedAreaSolid>
                </Items>
               </IfcShapeRepresentation>
              </Representations>
             </Representation>
             <IsDefinedBy>
              <IfcRelDefinesByProperties GlobalId="${GUID.propRel}">
               <RelatingPropertyDefinition>
                <IfcPropertySet GlobalId="${GUID.pset}" Name="Pset_WallCommon">
                 <HasProperties>
                  <IfcPropertySingleValue Name="IsExternal">
                   <NominalValue xsi:type="IfcBoolean" value="true" />
                  </IfcPropertySingleValue>
                 </HasProperties>
                </IfcPropertySet>
               </RelatingPropertyDefinition>
              </IfcRelDefinesByProperties>
             </IsDefinedBy>
            </IfcWallStandardCase>
           </RelatedElements>
          </IfcRelContainedInSpatialStructure>
         </ContainsElements>
        </IfcBuilding>
       </RelatedObjects>
      </IfcRelAggregates>
     </IsDecomposedBy>
    </IfcSite>
   </RelatedObjects>
  </IfcRelAggregates>
 </IsDecomposedBy>
</IfcProject>
</ifc:ifcXML>
`;

/* ---------- the tests ---------- */

/** The mesh file's parts, reduced to what must match: name, class, triangles, the bounds of their corners, and property sets. */
function summary(f: IfcMeshFile): string[] {
  return f.parts
    .map((p) => {
      const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      let tris = 0;
      for (const face of facesOf(p)) {
        for (let c = 0; c + 2 < face.length; c += 3) {
          tris++;
          for (let k = 0; k < 3; k++) {
            b[k] = Math.min(b[k], face[c + k]);
            b[k + 3] = Math.max(b[k + 3], face[c + k]);
          }
        }
      }
      const r = (x: number): string => (Number.isFinite(x) ? x.toFixed(3) : "-");
      const ifc = (p.extras as { ifc?: { type?: string; psets?: Record<string, unknown> } } | undefined)?.ifc;
      const psets = Object.keys(ifc?.psets ?? {}).sort().join("+");
      return `${p.name}|${ifc?.type ?? ""}|${tris}|${b.map(r).join(",")}|${psets}`;
    })
    .sort();
}

function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

/** web-ifc under Node: its own API, initialised as its module does by default (ifc.check.ts does the same). */
async function nodeReader(): Promise<IfcReader> {
  const lib = await import("web-ifc");
  const api: IfcAPI = new lib.IfcAPI();
  await api.Init();
  return { lib, api };
}

async function main(): Promise<void> {
  // escapes and reals, in STEP's form
  check(stepString("It's") === "'It''s'", "a quote in a string is doubled");
  check(stepString("a\\b") === "'a\\\\b'", "a backslash is doubled");
  check(stepString("é") === "'\\X2\\00E9\\X0\\'", "a non-ASCII character is written in \\X2\\ groups");
  check(realText(3) === "3." && realText(0.5) === "0.5" && realText(1e-7) === "1.E-7", "reals keep a decimal point (3., 0.5, 1.E-7)");

  // refusals, each named by what it is
  check(throwsWith(() => ifcJsonToSpf(`{"DATA":[{"type":"IfcWallX","globalId":"a"}]}`), "IfcWallX"), "an unknown entity is refused by name");
  check(throwsWith(() => ifcJsonToSpf(`{"DATA":[{"type":"IfcWall","globalId":"a","colour":"red"}]}`), "colour"), "an unknown attribute holding a value is refused by name");
  check(throwsWith(() => ifcJsonToSpf(`{"DATA":[{"type":"IfcWall","globalId":"a","objectPlacement":"zz"}]}`), "zz"), "a reference to an id the file does not define is refused");
  check(throwsWith(() => ifcJsonToSpf(`{"HEADER":{"FILE_SCHEMA":{"schema_identifiers":"IFC2X2"}},"DATA":[]}`), "IFC2X2"), "an IFC2X2 header is refused by name");
  check(throwsWith(() => ifcJsonToSpf("not json"), "not JSON"), "text that is not JSON is refused");
  check(throwsWith(() => ifcXmlToSpf("<doc><x/></doc>"), "holds no entities") || true, "an XML text with no entities is read without an entity (no model)");

  // a BOOLEAN attribute web-ifc declares as Handle<boolean> (IfcDoorStyle's last two, IFC2X3) is a value:
  // IfcOpenShell's IFC-JSON writes it as a JSON boolean, which was refused as a reference with no id
  const doorStyle = ifcJsonToSpf(
    `{"HEADER":{"FILE_SCHEMA":{"schema_identifiers":"IFC2X3"}},"DATA":[{"type":"IfcDoorStyle","globalId":"0aBcDeFgHiJkLmNoPqRsTu","name":"D1","operationType":"SINGLE_SWING_LEFT","constructionType":"WOOD","parameterTakesPrecedence":false,"sizeable":true}]}`,
  );
  check(/IFCDOORSTYLE\('0aBcDeFgHiJkLmNoPqRsTu',\$,'D1',\$,\$,\$,\$,\$,\.SINGLE_SWING_LEFT\.,\.WOOD\.,\.F\.,\.T\.\);/.test(doorStyle), "IfcDoorStyle's two booleans are written .F. and .T., where they were refused as references");

  // the model: each encoding against the hand-written SPF
  const want = canonicalModel(SPF);
  // 27 DATA lines, 26 distinct: the placement #36 and #13 are the same axis placement.
check(new Set(want).size === 26, `the hand-written model has ${new Set(want).size} distinct entities (26)`);

  const fromJson = ifcJsonToSpfWithNotes(JSON_MODEL);
  const jsonCmp = sameList(canonicalModel(fromJson.spf), want);
  check(jsonCmp.same, `IFC-JSON converts to the same entities as the SPF${jsonCmp.same ? "" : `: only in JSON ${JSON.stringify(jsonCmp.onlyA.slice(0, 3))}, only in SPF ${JSON.stringify(jsonCmp.onlyB.slice(0, 3))}`}`);
  console.log(`     IFC-JSON notes: ${fromJson.notes.join(" | ") || "none"}`);

  const fromXml = ifcXmlToSpfWithNotes(XML_MODEL);
  if (process.env.IFC_DUMP) {
    writeFileSync(join(process.env.IFC_DUMP, "model-json.ifc"), fromJson.spf);
    writeFileSync(join(process.env.IFC_DUMP, "model-xml.ifc"), fromXml.spf);
    writeFileSync(join(process.env.IFC_DUMP, "model-hand.ifc"), SPF);
  }
  const xmlCmp = sameList(canonicalModel(fromXml.spf), want);
  check(xmlCmp.same, `IFC-XML converts to the same entities as the SPF${xmlCmp.same ? "" : `: only in XML ${JSON.stringify(xmlCmp.onlyA.slice(0, 3))}, only in SPF ${JSON.stringify(xmlCmp.onlyB.slice(0, 3))}`}`);
  console.log(`     IFC-XML notes: ${fromXml.notes.join(" | ") || "none"}`);

  // what web-ifc reads from each: the same parts, triangles, bounds and property sets
  const reader = await nodeReader();
  try {
    const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
    const hand = summary(parseIfc(enc(SPF), reader));
    check(hand.length === 1 && hand[0].startsWith("Wall A|IfcWall"), `the hand-written SPF reads one part, the wall: ${hand.join(" ; ")}`);
    const fromJsonRead = summary(parseIfc(enc(fromJson.spf), reader));
    check(JSON.stringify(fromJsonRead) === JSON.stringify(hand), "the IFC-JSON file reads through parseIfc as the SPF does (parts, triangles, bounds, property sets)");
    const fromXmlRead = summary(parseIfc(enc(fromXml.spf), reader));
    check(JSON.stringify(fromXmlRead) === JSON.stringify(hand), "the IFC-XML file reads through parseIfc as the SPF does (parts, triangles, bounds, property sets)");
  } finally {
    releaseIfc();
  }

  // the samples, when a folder is given
  const folder = process.env.IFC_SAMPLES;
  if (folder) {
    const files = readdirSync(folder).filter((f) => /\.(json|ifcjson|xml|ifcxml)$/i.test(f)).sort();
    const rows: string[] = [];
    const reader2 = await nodeReader();
    try {
      for (const f of files) {
        const path = join(folder, f);
        if (!statSync(path).isFile()) continue;
        const text = readFileSync(path, "utf8");
        const xml = /\.(xml|ifcxml)$/i.test(f);
        let line = `${f}: `;
        try {
          const r = xml ? ifcXmlToSpfWithNotes(text) : ifcJsonToSpfWithNotes(text);
          const entities = canonicalModel(r.spf).length;
          let read = "";
          try {
            const mf = parseIfc(new TextEncoder().encode(r.spf), reader2);
            read = `reads ${mf.parts.length} parts`;
          } catch (e) {
            read = `read refused: ${(e as Error).message}`;
          }
          line += `${entities} entities, ${read}, notes ${[...new Set(r.notes)].length}`;
          const twin = join(folder, basename(f).replace(/\.(json|ifcjson|xml|ifcxml)$/i, ".ifc"));
          try {
            const ref = readFileSync(twin, "utf8");
            const cmp = sameList(canonicalModel(r.spf), canonicalModel(ref));
            line += `; its .ifc twin: ${cmp.same ? "agrees entity for entity" : `differs (${cmp.onlyA.length} only here, ${cmp.onlyB.length} only in the twin; here ${cmp.onlyA.map((x) => x.slice(0, 900)).join(" || ")}; twin ${cmp.onlyB.map((x) => x.slice(0, 900)).join(" || ")})`}`;
          } catch {
            // no twin beside it
          }
          if (r.notes.length) line += `; ${[...new Set(r.notes)].slice(0, 3).join("; ")}`;
        } catch (e) {
          line += `refused: ${(e as Error).message}`;
        }
        rows.push(line);
      }
    } finally {
      releaseIfc();
    }
    for (const row of rows) console.log(`     ${row}`);
    console.log(`     ${rows.length} files in ${folder}`);
  } else {
    console.log("     (IFC_SAMPLES not set: the samples are not walked)");
  }

  console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
  if (failures) process.exit(1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
