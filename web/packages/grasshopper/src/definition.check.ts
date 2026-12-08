// Checks the graph (definition.ts) and the entry point (index.ts) with a small definition written
// out here as .ghx text: a slider, a panel, an addition wired from the slider and into the panel,
// a canvas group, a Python script, a floating point parameter with persistent points, an expression
// on an input, a toggle, a value list, a colour swatch and an unknown component. Run from web/:
//   npx tsx packages/grasshopper/src/definition.check.ts

import { GhFormatError } from "./archive.ts";
import { readGrasshopper } from "./index.ts";

let passed = 0;
function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed++;
}
const bytesOfText = (s: string) => new TextEncoder().encode(s);

// Ids, written out so the checks read plainly.
const SLIDER = "aaaaaaa1-0000-4000-8000-000000000001";
const ADD = "aaaaaaa2-0000-4000-8000-000000000002";
const ADD_OUT = "aaaaaaa2-0000-4000-8000-000000000012";
const PANEL = "aaaaaaa3-0000-4000-8000-000000000003";
const GROUP = "aaaaaaa4-0000-4000-8000-000000000004";
const SCRIPT = "aaaaaaa5-0000-4000-8000-000000000005";
const SCRIPT_IN = "aaaaaaa5-0000-4000-8000-000000000015";
const POINT = "aaaaaaa6-0000-4000-8000-000000000006";
const TOGGLE = "aaaaaaa7-0000-4000-8000-000000000007";
const VALUES = "aaaaaaa8-0000-4000-8000-000000000008";
const SWATCH = "aaaaaaa9-0000-4000-8000-000000000009";
const MYSTERY = "aaaaaaab-0000-4000-8000-00000000000b";

const TYPE = {
  slider: "57da07bd-ecab-415d-9d86-af36d7073abc",
  add: "59daf374-bc21-4a5e-8282-5504fb7ae9ae",
  panel: "2e78987b-9dfb-42a2-8b76-3941ea5f2ccd",
  group: "c552a431-af5b-46a9-a8a4-0fcbc27ef596",
  script: "9f5e4bb6-b0e3-4b26-a35c-cb4e1b1d2a10",
};

const XML = `﻿<?xml version="1.0" encoding="utf-8" standalone="yes"?>
<Archive name="Root">
  <!--Grasshopper archive-->
  <items count="1">
    <item name="ArchiveVersion" type_name="gh_version" type_code="80">
      <Major>0</Major>
      <Minor>2</Minor>
      <Revision>2</Revision>
    </item>
  </items>
  <chunks count="1">
    <chunk name="Definition">
      <items count="1">
        <item name="plugin_version" type_name="gh_version" type_code="80">
          <Major>0</Major>
          <Minor>9</Minor>
          <Revision>76</Revision>
        </item>
      </items>
      <chunks count="5">
        <chunk name="DocumentHeader">
          <items count="1">
            <item name="DocumentID" type_name="gh_guid" type_code="9">11111111-2222-3333-4444-555555555555</item>
          </items>
          <chunks count="0" />
        </chunk>
        <chunk name="DefinitionProperties">
          <items count="2">
            <item name="Name" type_name="gh_string" type_code="10">Demo.ghx</item>
            <item name="Description" type_name="gh_string" type_code="10"></item>
          </items>
          <chunks count="0" />
        </chunk>
        <chunk name="GHALibraries">
          <items count="1">
            <item name="Count" type_name="gh_int32" type_code="3">1</item>
          </items>
          <chunks count="1">
            <chunk name="Library" index="0">
              <items count="4">
                <item name="Name" type_name="gh_string" type_code="10">Kangaroo2 Components</item>
                <item name="Id" type_name="gh_guid" type_code="9">9c8808bc-ddee-45ca-8c66-05ca3cf4d394</item>
                <item name="Version" type_name="gh_string" type_code="10">2.0.0</item>
                <item name="Author" type_name="gh_string" type_code="10">Daniel</item>
              </items>
              <chunks count="0" />
            </chunk>
          </chunks>
        </chunk>
        <chunk name="RcpLayout">
          <items count="0" />
          <chunks count="0" />
        </chunk>
        <chunk name="DefinitionObjects">
          <items count="1">
            <item name="ObjectCount" type_name="gh_int32" type_code="3">10</item>
          </items>
          <chunks count="10">
            <chunk name="Object" index="0">
              <items count="2">
                <item name="GUID" type_name="gh_guid" type_code="9">${TYPE.slider}</item>
                <item name="Name" type_name="gh_string" type_code="10">Number Slider</item>
              </items>
              <chunks count="1">
                <chunk name="Container">
                  <items count="3">
                    <item name="InstanceGuid" type_name="gh_guid" type_code="9">${SLIDER}</item>
                    <item name="Name" type_name="gh_string" type_code="10">Number Slider</item>
                    <item name="NickName" type_name="gh_string" type_code="10">Speed</item>
                  </items>
                  <chunks count="2">
                    <chunk name="Attributes">
                      <items count="1">
                        <item name="Pivot" type_name="gh_drawing_pointf" type_code="31"><X>10</X><Y>20</Y></item>
                      </items>
                      <chunks count="0" />
                    </chunk>
                    <chunk name="Slider">
                      <items count="5">
                        <item name="Min" type_name="gh_double" type_code="6">0</item>
                        <item name="Max" type_name="gh_double" type_code="6">10</item>
                        <item name="Value" type_name="gh_double" type_code="6">4</item>
                        <item name="Digits" type_name="gh_int32" type_code="3">0</item>
                        <item name="Interval" type_name="gh_int32" type_code="3">1</item>
                      </items>
                      <chunks count="0" />
                    </chunk>
                  </chunks>
                </chunk>
              </chunks>
            </chunk>
            <chunk name="Object" index="1">
              <items count="2">
                <item name="GUID" type_name="gh_guid" type_code="9">${TYPE.add}</item>
                <item name="Name" type_name="gh_string" type_code="10">Addition</item>
              </items>
              <chunks count="1">
                <chunk name="Container">
                  <items count="5">
                    <item name="Hidden" type_name="gh_bool" type_code="1">true</item>
                    <item name="InstanceGuid" type_name="gh_guid" type_code="9">${ADD}</item>
                    <item name="Name" type_name="gh_string" type_code="10">Addition</item>
                    <item name="NickName" type_name="gh_string" type_code="10">+</item>
                    <item name="Description" type_name="gh_string" type_code="10">Add two numbers</item>
                  </items>
                  <chunks count="4">
                    <chunk name="Attributes">
                      <items count="1">
                        <item name="Pivot" type_name="gh_drawing_pointf" type_code="31"><X>100</X><Y>20</Y></item>
                      </items>
                      <chunks count="0" />
                    </chunk>
                    <chunk name="param_input" index="0">
                      <items count="5">
                        <item name="InstanceGuid" type_name="gh_guid" type_code="9">aaaaaaa2-0000-4000-8000-000000000022</item>
                        <item name="Name" type_name="gh_string" type_code="10">A</item>
                        <item name="NickName" type_name="gh_string" type_code="10">A</item>
                        <item name="Source" index="0" type_name="gh_guid" type_code="9">${SLIDER}</item>
                        <item name="SourceCount" type_name="gh_int32" type_code="3">1</item>
                      </items>
                      <chunks count="0" />
                    </chunk>
                    <chunk name="param_input" index="1">
                      <items count="8">
                        <item name="Access" type_name="gh_int32" type_code="3">1</item>
                        <item name="InstanceGuid" type_name="gh_guid" type_code="9">aaaaaaa2-0000-4000-8000-000000000023</item>
                        <item name="InternalExpression" type_name="gh_string" type_code="10">x*2</item>
                        <item name="Name" type_name="gh_string" type_code="10">B</item>
                        <item name="NickName" type_name="gh_string" type_code="10">B</item>
                        <item name="Optional" type_name="gh_bool" type_code="1">false</item>
                        <item name="SourceCount" type_name="gh_int32" type_code="3">0</item>
                        <item name="Mapping" type_name="gh_int32" type_code="3">0</item>
                      </items>
                      <chunks count="1">
                        <chunk name="PersistentData">
                          <items count="1">
                            <item name="Count" type_name="gh_int32" type_code="3">1</item>
                          </items>
                          <chunks count="1">
                            <chunk name="Branch" index="0">
                              <items count="2">
                                <item name="Count" type_name="gh_int32" type_code="3">1</item>
                                <item name="Path" type_name="gh_string" type_code="10">{0}</item>
                              </items>
                              <chunks count="1">
                                <chunk name="Item" index="0">
                                  <items count="1">
                                    <item name="number" type_name="gh_int32" type_code="3">3</item>
                                  </items>
                                  <chunks count="0" />
                                </chunk>
                              </chunks>
                            </chunk>
                          </chunks>
                        </chunk>
                      </chunks>
                    </chunk>
                    <chunk name="param_output" index="0">
                      <items count="7">
                        <item name="Access" type_name="gh_int32" type_code="3">0</item>
                        <item name="InstanceGuid" type_name="gh_guid" type_code="9">${ADD_OUT}</item>
                        <item name="Mapping" type_name="gh_int32" type_code="3">1</item>
                        <item name="Name" type_name="gh_string" type_code="10">Result</item>
                        <item name="NickName" type_name="gh_string" type_code="10">R</item>
                        <item name="SimplifyData" type_name="gh_bool" type_code="1">true</item>
                        <item name="SourceCount" type_name="gh_int32" type_code="3">0</item>
                      </items>
                      <chunks count="0" />
                    </chunk>
                  </chunks>
                </chunk>
              </chunks>
            </chunk>
            <chunk name="Object" index="2">
              <items count="2">
                <item name="GUID" type_name="gh_guid" type_code="9">${TYPE.panel}</item>
                <item name="Name" type_name="gh_string" type_code="10">Panel</item>
              </items>
              <chunks count="1">
                <chunk name="Container">
                  <items count="6">
                    <item name="InstanceGuid" type_name="gh_guid" type_code="9">${PANEL}</item>
                    <item name="Name" type_name="gh_string" type_code="10">Panel</item>
                    <item name="NickName" type_name="gh_string" type_code="10">Out</item>
                    <item name="Source" type_name="gh_guid" type_code="9">${ADD_OUT}</item>
                    <item name="UserText" type_name="gh_string" type_code="10">hello
world &amp; more</item>
                    <item name="Hidden" type_name="gh_bool" type_code="1">false</item>
                  </items>
                  <chunks count="2">
                    <chunk name="Attributes">
                      <items count="0" />
                      <chunks count="0" />
                    </chunk>
                    <chunk name="PanelProperties">
                      <items count="1">
                        <item name="Multiline" type_name="gh_bool" type_code="1">true</item>
                      </items>
                      <chunks count="0" />
                    </chunk>
                  </chunks>
                </chunk>
              </chunks>
            </chunk>
            <chunk name="Object" index="3">
              <items count="2">
                <item name="GUID" type_name="gh_guid" type_code="9">${TYPE.group}</item>
                <item name="Name" type_name="gh_string" type_code="10">Group</item>
              </items>
              <chunks count="1">
                <chunk name="Container">
                  <items count="7">
                    <item name="Colour" type_name="gh_drawing_color" type_code="36"><ARGB>150;255;0;0</ARGB></item>
                    <item name="ID" index="0" type_name="gh_guid" type_code="9">${ADD}</item>
                    <item name="ID" index="1" type_name="gh_guid" type_code="9">${SLIDER}</item>
                    <item name="ID_Count" type_name="gh_int32" type_code="3">2</item>
                    <item name="InstanceGuid" type_name="gh_guid" type_code="9">${GROUP}</item>
                    <item name="Name" type_name="gh_string" type_code="10">Group</item>
                    <item name="NickName" type_name="gh_string" type_code="10">G</item>
                  </items>
                  <chunks count="0" />
                </chunk>
              </chunks>
            </chunk>
            <chunk name="Object" index="4">
              <items count="2">
                <item name="GUID" type_name="gh_guid" type_code="9">${TYPE.script}</item>
                <item name="Name" type_name="gh_string" type_code="10">GhPython Script</item>
              </items>
              <chunks count="1">
                <chunk name="Container">
                  <items count="3">
                    <item name="CodeInput" type_name="gh_string" type_code="10">import Rhino
a = x * 2
out = a</item>
                    <item name="InstanceGuid" type_name="gh_guid" type_code="9">${SCRIPT}</item>
                    <item name="NickName" type_name="gh_string" type_code="10">Script</item>
                  </items>
                  <chunks count="1">
                    <chunk name="param_input" index="0">
                      <items count="4">
                        <item name="InstanceGuid" type_name="gh_guid" type_code="9">${SCRIPT_IN}</item>
                        <item name="Name" type_name="gh_string" type_code="10">x</item>
                        <item name="NickName" type_name="gh_string" type_code="10">x</item>
                        <item name="Source" index="0" type_name="gh_guid" type_code="9">${POINT}</item>
                      </items>
                      <chunks count="0" />
                    </chunk>
                  </chunks>
                </chunk>
              </chunks>
            </chunk>
            <chunk name="Object" index="5">
              <items count="2">
                <item name="GUID" type_name="gh_guid" type_code="9">bbbbbbb1-0000-4000-8000-000000000001</item>
                <item name="Name" type_name="gh_string" type_code="10">Point</item>
              </items>
              <chunks count="1">
                <chunk name="Container">
                  <items count="3">
                    <item name="InstanceGuid" type_name="gh_guid" type_code="9">${POINT}</item>
                    <item name="Name" type_name="gh_string" type_code="10">Point</item>
                    <item name="NickName" type_name="gh_string" type_code="10">Pt</item>
                  </items>
                  <chunks count="1">
                    <chunk name="PersistentData">
                      <items count="1">
                        <item name="Count" type_name="gh_int32" type_code="3">2</item>
                      </items>
                      <chunks count="2">
                        <chunk name="Branch" index="0">
                          <items count="2">
                            <item name="Count" type_name="gh_int32" type_code="3">2</item>
                            <item name="Path" type_name="gh_string" type_code="10">{0}</item>
                          </items>
                          <chunks count="2">
                            <chunk name="Item" index="0">
                              <items count="1">
                                <item name="Coordinate" type_name="gh_drawing_point" type_code="51"><X>0</X><Y>0</Y><Z>0</Z></item>
                              </items>
                              <chunks count="0" />
                            </chunk>
                            <chunk name="Item" index="1">
                              <items count="1">
                                <item name="Coordinate" type_name="gh_point3d" type_code="51"><X>1</X><Y>2</Y><Z>3</Z></item>
                              </items>
                              <chunks count="0" />
                            </chunk>
                          </chunks>
                        </chunk>
                        <chunk name="Branch" index="1">
                          <items count="2">
                            <item name="Count" type_name="gh_int32" type_code="3">1</item>
                            <item name="Path" type_name="gh_string" type_code="10">{0;1}</item>
                          </items>
                          <chunks count="1">
                            <chunk name="Item" index="0">
                              <items count="1">
                                <item name="number" type_name="gh_int32" type_code="3">5</item>
                              </items>
                              <chunks count="0" />
                            </chunk>
                          </chunks>
                        </chunk>
                      </chunks>
                    </chunk>
                  </chunks>
                </chunk>
              </chunks>
            </chunk>
            <chunk name="Object" index="6">
              <items count="2">
                <item name="GUID" type_name="gh_guid" type_code="9">${TYPE.slider}</item>
                <item name="Name" type_name="gh_string" type_code="10">Boolean Toggle</item>
              </items>
              <chunks count="1">
                <chunk name="Container">
                  <items count="3">
                    <item name="InstanceGuid" type_name="gh_guid" type_code="9">${TOGGLE}</item>
                    <item name="Name" type_name="gh_string" type_code="10">Boolean Toggle</item>
                    <item name="ToggleValue" type_name="gh_bool" type_code="1">true</item>
                  </items>
                  <chunks count="0" />
                </chunk>
              </chunks>
            </chunk>
            <chunk name="Object" index="7">
              <items count="2">
                <item name="GUID" type_name="gh_guid" type_code="9">${TYPE.slider}</item>
                <item name="Name" type_name="gh_string" type_code="10">Value List</item>
              </items>
              <chunks count="1">
                <chunk name="Container">
                  <items count="2">
                    <item name="InstanceGuid" type_name="gh_guid" type_code="9">${VALUES}</item>
                    <item name="Name" type_name="gh_string" type_code="10">Value List</item>
                  </items>
                  <chunks count="2">
                    <chunk name="ListItem" index="0">
                      <items count="3">
                        <item name="Expression" type_name="gh_string" type_code="10">&quot;low&quot;</item>
                        <item name="Name" type_name="gh_string" type_code="10">Low</item>
                        <item name="Selected" type_name="gh_bool" type_code="1">false</item>
                      </items>
                      <chunks count="0" />
                    </chunk>
                    <chunk name="ListItem" index="1">
                      <items count="3">
                        <item name="Expression" type_name="gh_string" type_code="10">&quot;high&quot;</item>
                        <item name="Name" type_name="gh_string" type_code="10">High</item>
                        <item name="Selected" type_name="gh_bool" type_code="1">true</item>
                      </items>
                      <chunks count="0" />
                    </chunk>
                  </chunks>
                </chunk>
              </chunks>
            </chunk>
            <chunk name="Object" index="8">
              <items count="2">
                <item name="GUID" type_name="gh_guid" type_code="9">${TYPE.slider}</item>
                <item name="Name" type_name="gh_string" type_code="10">Colour Swatch</item>
              </items>
              <chunks count="1">
                <chunk name="Container">
                  <items count="3">
                    <item name="InstanceGuid" type_name="gh_guid" type_code="9">${SWATCH}</item>
                    <item name="Name" type_name="gh_string" type_code="10">Colour Swatch</item>
                    <item name="SwatchColor" type_name="gh_drawing_color" type_code="36"><ARGB>255;10;20;30</ARGB></item>
                  </items>
                  <chunks count="0" />
                </chunk>
              </chunks>
            </chunk>
            <chunk name="Object" index="9">
              <items count="2">
                <item name="GUID" type_name="gh_guid" type_code="9">cccccccc-0000-4000-8000-00000000000c</item>
                <item name="Name" type_name="gh_string" type_code="10">Mystery Tool</item>
              </items>
              <chunks count="1">
                <chunk name="Container">
                  <items count="2">
                    <item name="InstanceGuid" type_name="gh_guid" type_code="9">${MYSTERY}</item>
                    <item name="Name" type_name="gh_string" type_code="10">Mystery Tool</item>
                  </items>
                  <chunks count="0" />
                </chunk>
              </chunks>
            </chunk>
          </chunks>
        </chunk>
      </chunks>
    </chunk>
  </chunks>
</Archive>
`;

const def = readGrasshopper(bytesOfText(XML), "Demo.ghx");
const byId = (id: string) => def.objects.find((o) => o.id === id)!;
const slider = byId(SLIDER);
const add = byId(ADD);
const panel = byId(PANEL);
const script = byId(SCRIPT);
const point = byId(POINT);
const toggle = byId(TOGGLE);
const values = byId(VALUES);
const swatch = byId(SWATCH);
const mystery = byId(MYSTERY);

// --- the definition --------------------------------------------------------------------------

ok(def.name === "Demo.ghx", "the definition is named by the file name given");
ok(def.pluginVersion === "0.9.76", "the plug-in version is major.minor.revision");
ok(def.objects.length === 10, "ten objects are read");
ok(def.groups.length === 1, "one canvas group is read");
ok(def.libraries.length === 1, "one library is listed");
ok(def.libraries[0].name === "Kangaroo2 Components" && def.libraries[0].id === "9c8808bc-ddee-45ca-8c66-05ca3cf4d394", "the library's name and id");
ok(def.libraries[0].version === "2.0.0" && def.libraries[0].author === "Daniel", "the library's version and author");
ok(def.wires.length === 3, "three wires are read");

// --- the slider ---------------------------------------------------------------------------------

ok(slider.id === SLIDER, "the slider's id is its InstanceGuid");
ok(slider.typeId === TYPE.slider, "the slider's type id is its GUID");
ok(slider.typeName === "Number Slider", "the slider's type name");
ok(slider.nickname === "Speed", "the slider's nickname");
ok(slider.kind === "slider", "the slider is a slider");
ok(slider.at !== null && slider.at.x === 10 && slider.at.y === 20, "the slider's position comes from its Pivot");
ok(slider.inputs.length === 0 && slider.outputs.length === 0, "a slider has no ports");
ok(slider.slider !== undefined, "the slider has its settings");
ok(slider.slider!.min === 0 && slider.slider!.max === 10, "the slider's range");
ok(slider.slider!.value === 4, "the slider's value");
ok(slider.slider!.digits === 0 && slider.slider!.integer === true, "a slider with no digits is an integer slider");
ok(slider.enabled === true && slider.preview === true, "a slider is enabled and previewed by default");
ok(slider.raw === undefined, "a slider keeps no raw chunk");

// --- the addition: ports, sources, access, modifiers, values, preview -------------------------

ok(add.kind === "component", "the addition is a component");
ok(add.nickname === "+", "the addition's nickname");
ok(add.preview === false, "a hidden component is not previewed");
ok(add.at !== null && add.at.x === 100, "the addition's position");
ok(add.inputs.length === 2 && add.outputs.length === 1, "two inputs and one output");
const inA = add.inputs[0];
ok(inA.id === "aaaaaaa2-0000-4000-8000-000000000022" && inA.name === "A" && inA.nickname === "A", "input A's id, name and nickname");
ok(inA.access === "item", "input A has item access by default");
ok(inA.sources.length === 1 && inA.sources[0] === SLIDER, "input A is fed by the slider");
ok(inA.values.length === 0, "input A has no persistent values");
ok(inA.modifiers.expression === null && !inA.modifiers.flatten && !inA.modifiers.graft, "input A has no modifiers");
const inB = add.inputs[1];
ok(inB.id === "aaaaaaa2-0000-4000-8000-000000000023" && inB.name === "B" && inB.nickname === "B", "input B's id, name and nickname");
ok(inB.access === "list", "input B has list access (Access 1)");
ok(inB.sources.length === 0, "input B has no source");
ok(inB.modifiers.expression === "x*2", "input B carries the expression x*2");
ok(inB.values.length === 1, "input B has one persistent value");
ok(inB.values[0].type === "integer" && inB.values[0].value === 3, "the persistent value is the integer 3");
ok(inB.values[0].path.length === 1 && inB.values[0].path[0] === 0, "the persistent value sits at path {0}");
const outR = add.outputs[0];
ok(outR.id === ADD_OUT && outR.name === "Result" && outR.nickname === "R", "the output's id, name and nickname");
ok(outR.modifiers.flatten === true && outR.modifiers.graft === false, "output Mapping 1 is flatten");
ok(outR.modifiers.simplify === true, "output SimplifyData true is simplify");
ok(outR.modifiers.expression === null && outR.modifiers.reverse === false, "the output has no expression and no reverse");
ok(outR.access === "item" && outR.sources.length === 0 && outR.values.length === 0, "the output has no access change, sources or values");

// --- the panel: its text and the wire into it -------------------------------------------------

ok(panel.kind === "panel" && panel.typeName === "Panel", "the panel is a panel");
ok(panel.text === "hello\nworld & more", "the panel's text, with its entity decoded and its line break kept");
ok(panel.inputs.length === 0 && panel.outputs.length === 0, "a panel has no ports");
ok(panel.preview === true && panel.enabled === true, "a visible panel is previewed and enabled");

// --- the group ------------------------------------------------------------------------------

const g = def.groups[0];
ok(g.id === GROUP && g.name === "Group" && g.nickname === "G", "the group's id, name and nickname");
ok(g.colour !== null && g.colour.A === 150 && g.colour.R === 255 && g.colour.G === 0 && g.colour.B === 0, "the group's colour");
ok(g.members.length === 2 && g.members[0] === ADD && g.members[1] === SLIDER, "the group lists its members in index order");
ok(byId(GROUP).kind === "group", "the group is also an object of kind group");

// --- the Python script -------------------------------------------------------------------------

ok(script.kind === "script", "the GhPython Script is a script");
ok(script.script !== undefined && script.script.language === "python", "a GhPython script is Python");
ok(script.script!.code === "import Rhino\na = x * 2\nout = a", "the script's code, with its line breaks");
ok(script.inputs.length === 1 && script.inputs[0].name === "x", "the script has one input named x");
ok(script.inputs[0].sources[0] === POINT, "the script's input is fed by the point parameter");
ok(script.outputs.length === 0, "the script's output port is not written in this file");
ok(script.nickname === "Script", "the script's nickname");

// --- the floating point parameter with persistent points --------------------------------------

ok(point.kind === "param", "a floating parameter with persistent data is a param");
ok(point.outputs.length === 1 && point.outputs[0].id === POINT, "a param's output is itself");
ok(point.outputs[0].values.length === 3, "the param holds three persistent values");
const pv = point.outputs[0].values;
ok(pv[0].type === "point" && pv[0].path.join() === "0", "the first point is typed point at path {0}");
ok(JSON.stringify(pv[0].value) === '{"X":0,"Y":0,"Z":0}', "the first point's coordinates");
ok(pv[1].type === "point" && pv[1].path.join() === "0", "the second point is also at path {0}");
ok(JSON.stringify(pv[1].value) === '{"X":1,"Y":2,"Z":3}', "the second point's coordinates");
ok(pv[2].type === "integer" && pv[2].path.join() === "0,1", "a value at path {0;1} is at path [0,1]");
ok(pv[2].value === 5, "the value at path {0;1} is 5");
ok(point.nickname === "Pt" && point.inputs.length === 0, "the param has a nickname and no inputs");

// --- the wires --------------------------------------------------------------------------------

const wire = (from: string, to: string) => def.wires.some((w) => w.from === from && w.to === to);
ok(wire(SLIDER, "aaaaaaa2-0000-4000-8000-000000000022"), "the slider wires into input A");
ok(wire(ADD_OUT, PANEL), "the addition's output wires into the panel");
ok(wire(POINT, SCRIPT_IN), "the point parameter wires into the script's input");
ok(!def.wires.some((w) => w.to === "aaaaaaa2-0000-4000-8000-000000000023"), "input B, with an expression, has no wire");
ok(def.wires.every((w) => typeof w.from === "string" && typeof w.to === "string"), "every wire has a from and a to");
ok(new Set(def.wires.map((w) => `${w.from}>${w.to}`)).size === def.wires.length, "no wire is listed twice");

// --- the toggle, value list, swatch and an unknown component ----------------------------------

ok(toggle.kind === "toggle" && toggle.toggle === true, "a toggle keeps its value");
ok(values.kind === "valuelist", "a value list is a valuelist");
ok(values.choices !== undefined && values.choices.length === 2, "a value list keeps its two choices");
ok(values.choices![0].name === "Low" && values.choices![0].expression === '"low"' && values.choices![0].selected === false, "the first choice");
ok(values.choices![1].name === "High" && values.choices![1].expression === '"high"' && values.choices![1].selected === true, "the selected choice");
ok(swatch.kind === "colour" && swatch.colour !== undefined, "a colour swatch keeps its colour");
ok(swatch.colour!.A === 255 && swatch.colour!.R === 10 && swatch.colour!.G === 20 && swatch.colour!.B === 30, "the swatch's ARGB colour");
ok(mystery.kind === "other" && mystery.raw !== undefined, "an unknown component is kind other and keeps its raw chunk");
ok(mystery.raw!.name === "Object", "the raw chunk is the object's own chunk");

// --- the entry point's errors --------------------------------------------------------------

function errorOf(fn: () => unknown): string | null {
  try {
    fn();
  } catch (e) {
    return e instanceof GhFormatError ? e.message : `NOT A GhFormatError: ${(e as Error).message}`;
  }
  return null;
}
ok(errorOf(() => readGrasshopper(bytesOfText(XML), "x")) === null, "the definition reads without an error");
ok(/is not well-formed XML at line/.test(errorOf(() => readGrasshopper(bytesOfText(XML.replace("</Archive>", "</Archiv>")), "x")) ?? ""), "a broken file names its line");
ok(/root element is <Other>/.test(errorOf(() => readGrasshopper(bytesOfText('<Other name="Root"/>'), "x")) ?? ""), "a file with the wrong root is refused");
ok(/has no Definition chunk/.test(errorOf(() => readGrasshopper(bytesOfText('<Archive name="Root"></Archive>'), "x")) ?? ""), "a file with no Definition is refused");
ok(/damaged/.test(errorOf(() => readGrasshopper(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]), "x")) ?? ""), "bytes that are neither XML nor DEFLATE are refused as damaged");
ok(errorOf(() => readGrasshopper(new Uint8Array(0), "x")) !== null, "an empty file is an error");
ok(readGrasshopper(bytesOfText("   \n<Archive name=\"Root\"><chunks count=\"1\"><chunk name=\"Definition\"></chunk></chunks></Archive>"), "w").name === "w", "leading white space before the XML is fine");
ok(readGrasshopper(bytesOfText("﻿\n<?xml version=\"1.0\"?>\n<Archive name=\"Root\"><chunks count=\"1\"><chunk name=\"Definition\"></chunk></chunks></Archive>"), "b").objects.length === 0, "a file with an empty Definition has no objects");

// the minimal definition: no objects, no wires, no libraries, no version
const bare = readGrasshopper(bytesOfText('<Archive name="Root"><chunks count="1"><chunk name="Definition"></chunk></chunks></Archive>'), "bare");
ok(bare.objects.length === 0 && bare.wires.length === 0 && bare.groups.length === 0, "a bare definition is empty");
ok(bare.libraries.length === 0 && bare.pluginVersion === null, "a bare definition has no libraries and no version");

console.log(`definition.check.ts: ${passed} assertions passed`);
